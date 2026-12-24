import {
  openSystemSettings,
  native,
  NativeIssue,
  optional,
  systemInfo,
  wechat,
  type WechatContext,
} from '../../platform/wechat.ts'

import {
  ensurePermission,
  requestPermissionList,
  permissionLabel,
  type PermissionOptions,
  type PermissionSettingsOptions,
} from './flow.ts'
export type { PermissionOptions, PermissionSettingsOptions } from './flow.ts'

export type PermissionName = 'camera' | 'microphone' | 'location' | 'bluetooth'
export type PermissionStatus = {
  state: 'granted' | 'denied' | 'not_requested' | 'unknown'
  source: 'mini_program' | 'system'
  /** 只有原生宿主已明确区分时才提供；不能从 unknown 推断永久拒绝。 */
  restriction?: 'refused' | 'blocked'
  next: 'none' | 'request' | 'open_settings' | 'native_prompt' | 'manual'
}
const scopes = { camera: 'scope.camera', microphone: 'scope.record', location: 'scope.userLocation' } as const
const systemKeys = {
  camera: 'cameraAuthorized',
  microphone: 'microphoneAuthorized',
  location: 'locationAuthorized',
  bluetooth: 'bluetoothAuthorized',
} as const
type Settings = { authSetting?: Record<string, boolean | undefined> }
const messages = { unsupported: '此端未接入该授权操作。请按设备的系统设置指引处理。' }

function validate(name: PermissionName) {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(systemKeys, name))
    throw new NativeIssue('unsupported')
}
async function readStatus(host: WechatContext, name: PermissionName): Promise<PermissionStatus> {
  validate(name)
  if (!host.runtime) throw new NativeIssue('unsupported')
  const appSetting = systemInfo<Record<string, unknown>>(host, 'getAppAuthorizeSetting')
  const system = appSetting?.[systemKeys[name]]
  if (system === 'denied') return { state: 'denied', source: 'system', next: 'open_settings' }
  if (name === 'bluetooth') {
    if (system === 'authorized') return { state: 'granted', source: 'system', next: 'none' }
    if (system === 'non determined')
      return { state: 'not_requested', source: 'system', next: 'native_prompt' }
    // 这一字段由微信明确标记仅 iOS 有效；没有字段不是授权或拒绝的证据。
    return { state: 'unknown', source: 'system', next: 'manual' }
  }
  const settings = await native<Settings>(host, 'getSetting')
  if (
    !settings?.authSetting ||
    typeof settings.authSetting !== 'object' ||
    Array.isArray(settings.authSetting)
  )
    throw new NativeIssue('execution_failed')
  const grant = settings.authSetting[scopes[name]]
  if (grant !== undefined && typeof grant !== 'boolean') throw new NativeIssue('execution_failed')
  if (grant === false) return { state: 'denied', source: 'mini_program', next: 'open_settings' }
  if (grant === true) {
    if (system === 'non determined')
      return { state: 'not_requested', source: 'system', next: 'native_prompt' }
    return { state: 'granted', source: 'mini_program', next: 'none' }
  }
  return { state: 'not_requested', source: 'mini_program', next: 'request' }
}

async function request(host: WechatContext, name: PermissionName): Promise<PermissionStatus> {
  const before = await readStatus(host, name)
  if (before.state === 'granted') return before
  if (before.state === 'denied')
    throw new NativeIssue('permission_denied', '已拒绝授权；如需继续，请主动打开设置。')
  if (name === 'bluetooth' || before.next !== 'request')
    throw new NativeIssue('unsupported', '此权限由系统在对应功能中询问，不会提前弹授权框。')
  // 已拒绝时不自动跳设置；尊重宿主的隐私弹窗、申报和操作限制。
  await native(host, 'authorize', { scope: scopes[name] }, { timeoutMs: 90_000 })
  const after = await readStatus(host, name)
  if (after.state === 'denied') throw new NativeIssue('permission_denied')
  if (after.state !== 'granted') throw new NativeIssue('unavailable', '尚未确认已授权，请重新检查。')
  return after
}

const asking = new WeakSet<object>()
async function exclusive<T>(host: WechatContext, run: () => Promise<T>): Promise<T> {
  if (!host.runtime) throw new NativeIssue('unsupported')
  if (asking.has(host.runtime)) throw new NativeIssue('unavailable', '授权尚在处理中，请等待系统结果。')
  asking.add(host.runtime)
  try {
    return await run()
  } finally {
    asking.delete(host.runtime)
  }
}

async function open(host: WechatContext, name: PermissionName, options: PermissionSettingsOptions = {}) {
  validate(name)
  if (name === 'bluetooth' || options.system) {
    await openSystemSettings(host, 'openAppAuthorizeSetting', options.timeoutMs ?? 90_000, options.signal)
  } else {
    await native(host, 'openSetting', {}, { timeoutMs: options.timeoutMs ?? 90_000, signal: options.signal })
  }
  return readStatus(host, name)
}
const port = (host: WechatContext) => ({
  read: (name: PermissionName) => readStatus(host, name),
  request: (name: PermissionName) => request(host, name),
  open: (name: PermissionName, options: PermissionSettingsOptions) => open(host, name, options),
})
function guided(host: WechatContext, options: PermissionOptions): PermissionOptions {
  if (!options.promptSettings || options.confirmSettings) return options
  return {
    ...options,
    confirmSettings: async (name) => {
      const answer = await native<{ confirm: boolean }>(
        host,
        'showModal',
        {
          title: '需要授权',
          content: '使用当前功能需要' + permissionLabel[name] + '权限；是否前往设置？',
          confirmText: '去设置',
          cancelText: '取消',
        },
        { timeoutMs: options.timeoutMs ?? 90_000, signal: options.signal },
      )
      return answer.confirm === true
    },
  }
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
    return optional('permission.request', host, () => exclusive(host, () => request(host, name)), messages)
  },
  /** 默认不重复弹窗，不自动跳设置；可传用户确认后的设置恢复回调。 */
  async ensure(name: PermissionName, options: PermissionOptions = {}) {
    const host = wechat()
    return optional(
      'permission.ensure',
      host,
      () => exclusive(host, () => ensurePermission(port(host), name, guided(host, options))),
      messages,
    )
  },
  /** 一次请求本任务需要的权限，例如 permission.requestAll(['camera','microphone'])。 */
  async requestAll(names: readonly PermissionName[], options: PermissionOptions = {}) {
    const host = wechat()
    return optional(
      'permission.requestAll',
      host,
      () => exclusive(host, () => requestPermissionList(port(host), names, guided(host, options))),
      messages,
    )
  },
  /** 用户主动点击后打开设置；返回后只读真实状态。 */
  async openSettings(name: PermissionName, options: PermissionSettingsOptions = {}) {
    const host = wechat()
    return optional(
      'permission.openSettings',
      host,
      () => exclusive(host, () => open(host, name, options)),
      messages,
    )
  },
}
