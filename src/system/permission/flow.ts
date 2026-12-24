import { NativeIssue } from '../../platform/wechat.ts'
export type PermissionName = 'camera' | 'microphone' | 'location' | 'bluetooth'
export type PermissionStatus = {
  state: 'granted' | 'denied' | 'not_requested' | 'unknown'
  source: 'mini_program' | 'system'
  /** 只有原生宿主已明确区分时才提供；不能从 unknown 推断永久拒绝。 */
  restriction?: 'refused' | 'blocked'
  next: 'none' | 'request' | 'open_settings' | 'native_prompt' | 'manual'
}

export type PermissionOptions = {
  /** 只取消后续步骤；系统当前授权弹窗仍由用户关闭。 */
  signal?: AbortSignal
  /** 用户点击后，可使用 SDK 的默认「去设置」确认；默认 false。 */
  promptSettings?: boolean
  /** 自定义提示优先于默认提示；必须由宿主显示明确的「去设置」确认，并等待用户选择；默认不跳转。 */
  confirmSettings?: (name: PermissionName, status: PermissionStatus) => boolean | Promise<boolean>
  timeoutMs?: number
}
export type PermissionSettingsOptions = Pick<PermissionOptions, 'signal' | 'timeoutMs'> & { system?: boolean }
type FlowPort = {
  read(name: PermissionName): Promise<PermissionStatus>
  request(name: PermissionName): Promise<PermissionStatus>
  open(name: PermissionName, options: PermissionSettingsOptions): Promise<PermissionStatus>
}
export const permissionLabel: Record<PermissionName, string> = {
  camera: '相机',
  microphone: '麦克风',
  location: '位置',
  bluetooth: '蓝牙',
}
export const permissionNames = ['camera', 'microphone', 'location', 'bluetooth'] as const
export function validatePermission(name: PermissionName) {
  if (!(permissionNames as readonly string[]).includes(name)) throw new NativeIssue('unsupported')
}
export function checkPermissionCancellation(signal?: AbortSignal) {
  if (signal?.aborted) throw new NativeIssue('cancelled')
}

/** 仅按用户明确选择恢复：先查，首次申请；需要设置时展示确认并复检，不自动循环申请。 */
export async function ensurePermission(
  port: FlowPort,
  name: PermissionName,
  options: PermissionOptions = {},
) {
  validatePermission(name)
  checkPermissionCancellation(options.signal)
  let before = await port.read(name)
  checkPermissionCancellation(options.signal)
  if (before.state === 'granted') return before
  if (before.state !== 'denied') {
    try {
      const accepted = await port.request(name)
      checkPermissionCancellation(options.signal)
      if (accepted.state !== 'granted') throw new NativeIssue('unavailable', '尚未确认授权。')
      return accepted
    } catch (error) {
      if (!(error instanceof NativeIssue) || error.reason !== 'permission_denied' || !options.confirmSettings)
        throw error
      before = await port.read(name)
    }
  }
  if (before.state === 'granted') return before
  if (before.state !== 'denied' || !options.confirmSettings)
    throw new NativeIssue('permission_denied', '未获得授权，请按页面提示主动前往设置。')
  checkPermissionCancellation(options.signal)
  if (!(await options.confirmSettings(name, before))) throw new NativeIssue('cancelled')
  checkPermissionCancellation(options.signal)
  const after = await port.open(name, {
    system: before.source === 'system',
    signal: options.signal,
    timeoutMs: options.timeoutMs,
  })
  checkPermissionCancellation(options.signal)
  if (after.state !== 'granted')
    throw new NativeIssue(
      after.state === 'denied' ? 'permission_denied' : 'unavailable',
      '设置返回后尚未确认授权。',
    )
  return after
}

/** 请求当前任务列出的权限，不请求未列出的项目；首次拒绝/取消即停止。 */
export async function requestPermissionList(
  port: FlowPort,
  names: readonly PermissionName[],
  options: PermissionOptions = {},
) {
  checkPermissionCancellation(options.signal)
  if (!Array.isArray(names)) throw new NativeIssue('execution_failed', 'names 应为权限名称数组。')
  for (const name of names) validatePermission(name)
  const granted: Partial<Record<PermissionName, PermissionStatus>> = {}
  for (const name of new Set<PermissionName>(names)) {
    checkPermissionCancellation(options.signal)
    granted[name] = await ensurePermission(port, name, options)
  }
  return granted
}
