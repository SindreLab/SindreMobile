import { capabilityFailure, type Reason, type Result } from './capability.ts'

type Runtime = Record<string, unknown>
type Context = { platform: 'WEAPP' | 'H5' | 'UNKNOWN'; runtime?: Runtime }
export type NativeWait = { timeoutMs?: number; signal?: AbortSignal }
declare const wx: Runtime | undefined

/** 只选择本次构建的平台；不会在导入模块时请求权限或启动硬件。 */
export function wechat(): Context {
  let env: string | undefined
  // 某些原生宿主不提供 Node 的 process；避免这种宿主在可选能力降级前崩溃。
  try { env = process.env.TARO_ENV } catch { return { platform: 'UNKNOWN' } }
  if (env === 'weapp') return { platform: 'WEAPP', runtime: typeof wx === 'undefined' ? undefined : wx }
  return { platform: env === 'h5' ? 'H5' : 'UNKNOWN' }
}
export type WechatContext = ReturnType<typeof wechat>

/** 保存已分类的结果、官方错误号和库内提示，不携带原生错误原文。 */
export class NativeIssue extends Error {
  readonly reason: Reason
  readonly code?: number
  constructor(reason: Reason, message = '', code?: number) { super(message); this.reason = reason; this.code = code }
}

export function issue(cause: unknown): NativeIssue {
  if (cause instanceof NativeIssue) return cause
  const value = cause && typeof cause === 'object' ? cause as Record<string, unknown> : {}
  const code = typeof value.errCode === 'number' ? value.errCode : undefined
  const detail = typeof value.errMsg === 'string' ? value.errMsg : ''
  if (value.name === 'AbortError' || /\b(cancelled|canceled|cancel)\b/i.test(detail)) return new NativeIssue('cancelled', '', code)
  if (value.name === 'NotAllowedError' || value.name === 'SecurityError' ||
      /\bauth(?:orize)? (?:deny|denied)|\buser denied|\bpermission denied/i.test(detail)) return new NativeIssue('permission_denied', '', code)
  return new NativeIssue('execution_failed', '', code)
}

export function method<T extends (...args: never[]) => unknown>(host: Context, name: string): T {
  const fn = host.runtime?.[name]
  if (typeof fn !== 'function') throw new NativeIssue('unsupported')
  return fn.bind(host.runtime) as T
}
export function systemInfo<T>(host: Context, name: string): T | undefined {
  const fn = host.runtime?.[name]
  if (typeof fn !== 'function') return undefined
  try { return fn.call(host.runtime) as T } catch { return undefined }
}

type NativeOptions<T> = Record<string, unknown> & { success: (value: T) => void; fail: (cause: unknown) => void }

/** 回调只结算一次。取消可停止本地等待；只有对应模块才决定是否能撤销原生动作。 */
export function native<T>(
  host: Context, name: string, args: Record<string, unknown> = {}, wait: NativeWait = {},
  lateSuccess?: () => void,
): Promise<T> {
  const fn = method<(opts: NativeOptions<T>) => void>(host, name)
  const timeout = wait.timeoutMs ?? 3500
  if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 120_000) throw new NativeIssue('execution_failed', '等待时间不在支持范围。')
  const { signal } = wait
  if (signal?.aborted) throw new NativeIssue('cancelled')
  return new Promise<T>((resolve, reject) => {
    let state: 'waiting' | 'finished' | 'abandoned' = 'waiting'
    const expire = () => fail(new NativeIssue('unavailable'), true)
    const abort = () => fail(new NativeIssue('cancelled'), true)
    const timer = setTimeout(expire, timeout)
    const clear = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
    const fail = (cause: unknown, abandoned = false) => {
      if (state !== 'waiting') return
      state = abandoned ? 'abandoned' : 'finished'
      clear()
      reject(issue(cause))
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      fn({
        ...args,
        success(value) {
          if (state === 'abandoned') {
            state = 'finished'
            lateSuccess?.()
          } else if (state === 'waiting') {
            state = 'finished'
            clear()
            resolve(value)
          }
        },
        fail: cause => fail(cause),
      })
    } catch (cause) { fail(cause) }
  })
}

const defaultMessage: Record<Reason, string> = {
  unsupported: '当前平台未接入此能力。',
  permission_denied: '未获授权。可按页面提示前往设置后再试。',
  unavailable: '设备暂不可用或未响应；请检查设置后再试。',
  execution_failed: '操作未完成，请重试。',
  cancelled: '已取消。',
}

export async function optional<T>(name: string, host: { platform: string }, operation: () => Promise<T>,
  messages: Partial<Record<Reason, string>> = {}): Promise<Result<T>> {
  try { return { ok: true, value: await operation() } }
  catch (cause) {
    const fault = issue(cause)
    return capabilityFailure(name, host.platform, fault.reason, fault.message || messages[fault.reason] || defaultMessage[fault.reason])
  }
}

export function checkedText(value: string, hint: string): string {
  if (typeof value !== 'string' || !value.length || value.includes('\0')) throw new NativeIssue('execution_failed', hint)
  return value
}

/** 系统设置成功打开不代表授权；真实 hide→show 后才读当前状态。 */
export async function openSystemSettings(host: WechatContext, api: 'openAppAuthorizeSetting' | 'openSystemBluetoothSetting', timeout: number, signal?: AbortSignal) {
  type Callback = (fn: () => void) => void
  const addHide = method<Callback>(host, 'onAppHide'), removeHide = method<Callback>(host, 'offAppHide')
  const addShow = method<Callback>(host, 'onAppShow'), removeShow = method<Callback>(host, 'offAppShow')
  method(host, api)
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
    await native(host, api, {}, { timeoutMs: timeout, signal })
    if (!await returned) {
      if (signal?.aborted) throw new NativeIssue('cancelled')
      throw new NativeIssue('unavailable', '尚未收到返回应用事件，请回到页面后复查。')
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    try { if (hideRegistered) removeHide(onHide) }
    finally { if (showRegistered) removeShow(onShow) }
  }
}
