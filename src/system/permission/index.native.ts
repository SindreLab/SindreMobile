import * as RN from 'react-native'
import { hosts } from '../../hardware/wireless/index.ts'
import {
  AppState,
  Linking,
  PermissionsAndroid as android,
  Platform,
  nativeCall,
} from '../../hardware/wireless/runtime.native.ts'
import { NativeIssue } from '../../platform/wechat.ts'
import type { PermissionName, PermissionStatus } from './index.ts'
export type { PermissionName, PermissionStatus } from './index.ts'
import {
  ensurePermission,
  requestPermissionList,
  permissionLabel,
  type PermissionOptions,
  type PermissionSettingsOptions,
} from './flow.ts'
export type { PermissionOptions, PermissionSettingsOptions } from './flow.ts'

const iosNames = {
  camera: 'ios.permission.CAMERA',
  microphone: 'ios.permission.MICROPHONE',
  location: 'ios.permission.LOCATION_WHEN_IN_USE',
  bluetooth: 'ios.permission.BLUETOOTH',
} as const
type PromptResponse = {
  status: 'granted' | 'denied' | 'undetermined'
  granted: boolean
  canAskAgain: boolean
}
type PromptHost = { check(): Promise<PromptResponse>; request(): Promise<PromptResponse> }
const nativePorts = new Map<PermissionName, PromptHost>()
/** @internal 已挂载的官方 Expo 能力可以提供自己的授权状态；卸载仅移除自己。 */
export function registerNativePermissionHost(name: PermissionName, port: PromptHost) {
  valid(name)
  nativePorts.set(name, port)
  return () => {
    if (nativePorts.get(name) === port) nativePorts.delete(name)
  }
}
const refused = new Map<PermissionName, 'refused' | 'blocked'>()
let prompting = false
const status = (
  state: PermissionStatus['state'],
  next: PermissionStatus['next'],
  restriction?: PermissionStatus['restriction'],
): PermissionStatus => ({ state, next, source: 'system', ...(restriction ? { restriction } : {}) })
function official(value: PromptResponse): PermissionStatus {
  if (value.granted && value.status === 'granted') return status('granted', 'none')
  if (value.status === 'undetermined') return status('not_requested', 'request')
  if (value.status === 'denied')
    return status('denied', 'open_settings', value.canAskAgain ? 'refused' : 'blocked')
  throw new NativeIssue('unavailable', '系统未返回可确认的权限状态。')
}
function valid(name: PermissionName) {
  if (!Object.hasOwn(iosNames, name)) throw new NativeIssue('unsupported')
}
function androidNames(name: PermissionName) {
  const p = android.PERMISSIONS
  if (name === 'bluetooth')
    return Number(Platform.Version) >= 31 ? [p.BLUETOOTH_SCAN, p.BLUETOOTH_CONNECT] : [p.ACCESS_FINE_LOCATION]
  return name === 'location' && Number(Platform.Version) >= 31
    ? [p.ACCESS_COARSE_LOCATION, p.ACCESS_FINE_LOCATION]
    : [name === 'camera' ? p.CAMERA : name === 'microphone' ? p.RECORD_AUDIO : p.ACCESS_FINE_LOCATION]
}
function iosStatus(value: string) {
  if (value === 'granted') return status('granted', 'none')
  if (value === 'blocked') return status('denied', 'open_settings', 'blocked')
  if (value === 'denied') return status('unknown', 'request') // 宿主不能区分未问与可再申请。
  if (value === 'unavailable')
    throw new NativeIssue('unsupported', '系统没有提供这个权限，或 App 未包含对应处理器。')
  throw new NativeIssue('unavailable', '无法确认完整授权。')
}
async function read(name: PermissionName): Promise<PermissionStatus> {
  valid(name)
  let result: PermissionStatus
  const port = nativePorts.get(name)
  if (port) result = official(await port.check())
  else if (Platform.OS === 'android') {
    const permissions = androidNames(name)
    if (permissions.some((value) => !value)) throw new NativeIssue('unsupported')
    result = (await Promise.all(permissions.map((p) => android.check(p)))).every((value) => value === true)
      ? status('granted', 'none')
      : status('unknown', 'request')
  } else {
    const driver = hosts().iosPermissions
    if (!driver) throw new NativeIssue('unsupported', 'iOS 应用未安装对应的授权处理器。')
    result = iosStatus(await driver.check(iosNames[name]))
  }
  if (result.state === 'granted') refused.delete(name)
  else if (result.restriction) refused.set(name, result.restriction)
  else if (refused.has(name)) return status('denied', 'open_settings', refused.get(name))
  return result
}
/** @internal 无线调用只读权限，不替用户弹授权框。 */
export async function requirePermission(name: PermissionName) {
  const s = await read(name)
  if (s.state !== 'granted') throw new NativeIssue('permission_denied', '请先主动授权，再使用此功能。')
}
async function exclusive<T>(run: () => Promise<T>): Promise<T> {
  if (prompting) throw new NativeIssue('unavailable', '上一项授权尚未结束。')
  prompting = true
  try {
    return await run()
  } finally {
    prompting = false
  }
}
async function request(name: PermissionName) {
  const before = await read(name)
  if (before.state === 'granted') return before
  if (before.next === 'open_settings')
    throw new NativeIssue('permission_denied', '已拒绝授权，请主动到应用设置中调整。')
  if (AppState.currentState !== 'active') throw new NativeIssue('unavailable', '请在应用前台点击授权。')
  const port = nativePorts.get(name)
  let answer: PermissionStatus
  if (port) answer = official(await port.request())
  else if (Platform.OS === 'android') {
    const names = androidNames(name),
      flags = await android.requestMultiple(names)
    if (names.every((key) => flags[key] === android.RESULTS.GRANTED)) answer = status('granted', 'none')
    else {
      const blocked =
        typeof android.RESULTS.NEVER_ASK_AGAIN === 'string' &&
        names.some((key) => flags[key] === android.RESULTS.NEVER_ASK_AGAIN)
      answer = status('denied', 'open_settings', blocked ? 'blocked' : 'refused')
    }
  } else answer = iosStatus(await hosts().iosPermissions!.request(iosNames[name]))
  if (answer.state !== 'granted') {
    refused.set(name, answer.restriction ?? 'refused')
    throw new NativeIssue('permission_denied')
  }
  const after = await read(name)
  if (after.state !== 'granted') throw new NativeIssue('unavailable', '系统尚未确认授权。')
  return after
}
async function open(
  name: PermissionName,
  { timeoutMs = 90_000, signal }: { timeoutMs?: number; signal?: AbortSignal },
) {
  valid(name)
  if (AppState.currentState !== 'active') throw new NativeIssue('unavailable', '请在应用前台点击设置。')
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000)
    throw new NativeIssue('execution_failed', '等待时间不在支持范围。')
  if (signal?.aborted) throw new NativeIssue('cancelled')
  let away = false,
    finish!: () => void
  const resumed = new Promise<void>((yes) => {
    finish = yes
  })
  // iOS 只 inactive 不证明离开过应用；只认实际 background -> active。
  const sub = AppState.addEventListener('change', (next) => {
    if (next === 'background') away = true
    else if (next === 'active' && away) finish()
  })
  let timer: ReturnType<typeof setTimeout> | undefined,
    onAbort = () => {}
  try {
    const stop = new Promise<never>((_, no) => {
      timer = setTimeout(
        () => no(new NativeIssue('unavailable', '尚未确认返回应用，可稍后重新检查。')),
        timeoutMs,
      )
      onAbort = () => no(new NativeIssue('cancelled'))
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    await Promise.race([Promise.all([Linking.openSettings(), resumed]), stop])
    return read(name)
  } finally {
    if (timer) clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
    sub.remove()
  }
}
const port = { read, request, open }
function guided(options: PermissionOptions): PermissionOptions {
  if (!options.promptSettings || options.confirmSettings) return options
  return {
    ...options,
    confirmSettings: (name) =>
      new Promise<boolean>((resolve, reject) => {
        if (!RN.Alert?.alert) {
          reject(new NativeIssue('unsupported', '此原生宿主未接入授权提示。'))
          return
        }
        RN.Alert.alert(
          '需要授权',
          '使用当前功能需要' + permissionLabel[name] + '权限；是否前往设置？',
          [
            { text: '取消', style: 'cancel', onPress: () => resolve(false) },
            { text: '去设置', onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        )
      }),
  }
}
export const permission = {
  getStatus: (name: PermissionName) => nativeCall('permission.getStatus', () => read(name)),
  request: (name: PermissionName) => nativeCall('permission.request', () => exclusive(() => request(name))),
  ensure: (name: PermissionName, options: PermissionOptions = {}) =>
    nativeCall('permission.ensure', () => exclusive(() => ensurePermission(port, name, guided(options)))),
  requestAll: (names: readonly PermissionName[], options: PermissionOptions = {}) =>
    nativeCall('permission.requestAll', () =>
      exclusive(() => requestPermissionList(port, names, guided(options))),
    ),
  openSettings: (name: PermissionName, options: PermissionSettingsOptions = {}) =>
    nativeCall('permission.openSettings', () => exclusive(() => open(name, options))),
}
