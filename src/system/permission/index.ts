import { method, native, NativeIssue, optional, systemInfo, wechat, type WechatContext } from '../../platform/wechat.ts'

export type PermissionName = 'camera' | 'microphone' | 'location' | 'bluetooth'
export type PermissionStatus = {
  state: 'granted' | 'denied' | 'not_requested' | 'unknown'
  source: 'mini_program' | 'system'
  next: 'none' | 'request' | 'open_settings' | 'native_prompt' | 'manual'
}
const scopes = { camera: 'scope.camera', microphone: 'scope.record', location: 'scope.userLocation' } as const
const systemKeys = { camera: 'cameraAuthorized', microphone: 'microphoneAuthorized',
  location: 'locationAuthorized', bluetooth: 'bluetoothAuthorized' } as const
type Settings = { authSetting?: Record<string, boolean | undefined> }
const messages = { unsupported: '此端未接入该授权操作。请按设备的系统设置指引处理。' }

function validate(name: PermissionName) {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(systemKeys, name)) throw new NativeIssue('unsupported')
}
async function readStatus(host: WechatContext, name: PermissionName): Promise<PermissionStatus> {
  validate(name)
  if (!host.runtime) throw new NativeIssue('unsupported')
  const appSetting = systemInfo<Record<string, unknown>>(host, 'getAppAuthorizeSetting')
  const system = appSetting?.[systemKeys[name]]
  if (system === 'denied') return { state: 'denied', source: 'system', next: 'open_settings' }
  if (name === 'bluetooth') {
    if (system === 'authorized') return { state: 'granted', source: 'system', next: 'none' }
    if (system === 'non determined') return { state: 'not_requested', source: 'system', next: 'native_prompt' }
    // 这一字段由微信明确标记仅 iOS 有效；没有字段不是授权或拒绝的证据。
    return { state: 'unknown', source: 'system', next: 'manual' }
  }
  const settings = await native<Settings>(host, 'getSetting')
  if (!settings?.authSetting || typeof settings.authSetting !== 'object' || Array.isArray(settings.authSetting)) throw new NativeIssue('execution_failed')
  const grant = settings.authSetting[scopes[name]]
  if (grant !== undefined && typeof grant !== 'boolean') throw new NativeIssue('execution_failed')
  if (grant === false) return { state: 'denied', source: 'mini_program', next: 'open_settings' }
  if (grant === true) {
    if (system === 'non determined') return { state: 'not_requested', source: 'system', next: 'native_prompt' }
    return { state: 'granted', source: 'mini_program', next: 'none' }
  }
  return { state: 'not_requested', source: 'mini_program', next: 'request' }
}

async function request(host: WechatContext, name: PermissionName): Promise<PermissionStatus> {
  const before = await readStatus(host, name)
  if (before.state === 'granted') return before
  if (before.state === 'denied') throw new NativeIssue('permission_denied', '已拒绝授权；如需继续，请主动打开设置。')
  if (name === 'bluetooth' || before.next !== 'request') throw new NativeIssue('unsupported', '此权限由系统在对应功能中询问，不会提前弹授权框。')
  // 已拒绝时不自动跳设置；尊重宿主的隐私弹窗、申报和操作限制。
  await native(host, 'authorize', { scope: scopes[name] }, { timeoutMs: 90_000 })
  const after = await readStatus(host, name)
  if (after.state === 'denied') throw new NativeIssue('permission_denied')
  if (after.state !== 'granted') throw new NativeIssue('unavailable', '尚未确认已授权，请重新检查。')
  return after
}

/** 系统设置成功打开不代表授权；真实 hide→show 后才读当前状态。 */
async function openSystemSettings(host: WechatContext, timeout: number, signal?: AbortSignal) {
  type Callback = (fn: () => void) => void
  const addHide = method<Callback>(host, 'onAppHide'), removeHide = method<Callback>(host, 'offAppHide')
  const addShow = method<Callback>(host, 'onAppShow'), removeShow = method<Callback>(host, 'offAppShow')
  method(host, 'openAppAuthorizeSetting')
  if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 120_000) throw new NativeIssue('execution_failed', '等待时间不在支持范围。')
  if (signal?.aborted) throw new NativeIssue('cancelled')
  let hidden = false
  let finish!: (returned: boolean) => void
  const returned = new Promise<boolean>(resolve => { finish = resolve })
  const onHide = () => { hidden = true }
  const onShow = () => { if (hidden) finish(true) }
  const abort = () => finish(false)
  const timer = setTimeout(() => finish(false), timeout)
  let hideRegistered = false, showRegistered = false
  try {
    addHide(onHide); hideRegistered = true
    addShow(onShow); showRegistered = true
    signal?.addEventListener('abort', abort, { once: true })
    await native(host, 'openAppAuthorizeSetting', {}, { timeoutMs: timeout, signal })
    if (!await returned) {
      if (signal?.aborted) throw new NativeIssue('cancelled')
      throw new NativeIssue('unavailable', '尚未收到返回应用事件；可回到页面后重新检查授权。')
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    try { if (hideRegistered) removeHide(onHide) }
    finally { if (showRegistered) removeShow(onShow) }
  }
}

const asking = new WeakSet<object>()
async function requestOnce(host: WechatContext, name: PermissionName): Promise<PermissionStatus> {
  validate(name)
  if (!host.runtime) throw new NativeIssue('unsupported')
  if (asking.has(host.runtime)) throw new NativeIssue('unavailable', '授权尚在处理中，请等待系统结果。')
  asking.add(host.runtime)
  try { return await request(host, name) }
  finally { asking.delete(host.runtime) }
}

export const permission = {
  /** 例：await permission.getStatus('camera')；只查，不弹窗。 */
  async getStatus(name: PermissionName) {
    const host = wechat()
    return optional('permission.getStatus', host, () => readStatus(host, name), messages)
  },
  /** 例：在用户点击后 await permission.request('location')；微信不会替用户确认。 */
  async request(name: PermissionName) {
    const host = wechat()
    return optional('permission.request', host, () => requestOnce(host, name), messages)
  },
  /** 例：await permission.ensure('camera')；已允许时不重复请求，拒绝后不自动跳设置。 */
  async ensure(name: PermissionName) {
    const host = wechat()
    return optional('permission.ensure', host, () => requestOnce(host, name), messages)
  },
  /** 例：在用户点击后 await permission.openSettings('camera')；系统拒绝时传 { system: true }。 */
  async openSettings(name: PermissionName, options: { system?: boolean; timeoutMs?: number; signal?: AbortSignal } = {}) {
    const host = wechat()
    return optional('permission.openSettings', host, async () => {
      validate(name)
      if (name === 'bluetooth' || options.system) {
        await openSystemSettings(host, options.timeoutMs ?? 90_000, options.signal)
      } else {
        await native(host, 'openSetting', {}, { timeoutMs: options.timeoutMs ?? 90_000, signal: options.signal })
      }
      return readStatus(host, name)
    }, messages)
  },
}
