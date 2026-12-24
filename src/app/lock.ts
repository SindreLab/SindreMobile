import { lifecycle as appLifecycle, type AppState } from 'sindremobile/app/lifecycle'
import type { Result } from '../platform/capability.ts'

export type LockState = 'locked' | 'covered' | 'unlocked'
type Verify = () => Promise<Result<boolean>>
type AppLife = Pick<typeof appLifecycle, 'getState' | 'onChange'>

/** 只锁住当前应用的受保护视图：系统解锁/服务器登录由 verify 提供，不保存密码、令牌或生物特征。
 * 例：createAppLock(() => biometric.verify('解锁本机工作台'))。组件卸载时 dispose()。
 */
export function createAppLock(verify: Verify, {
  afterMs = 30_000, lifecycle = appLifecycle, now = Date.now,
}: { afterMs?: number; lifecycle?: AppLife; now?: () => number } = {}) {
  if (!Number.isSafeInteger(afterMs) || afterMs < 0) throw RangeError('锁定间隔必须是非负整数毫秒。')
  const listeners = new Set<(state: LockState) => void>()
  let authorized = false, disposed = false, generation = 0, away: number | null = null
  let current: AppState = 'unknown', pending: Promise<Result<boolean>> | undefined
  const state = (): LockState => !authorized ? 'locked' : current !== 'foreground' ? 'covered' : 'unlocked'
  const notify = () => { for (const listener of listeners) listener(state()) }
  const lock = () => { generation++; authorized = false; notify() }
  const initial = lifecycle.getState()
  if (initial.ok) current = initial.value
  const subscription = lifecycle.onChange(({ state: next }) => {
    if (disposed || next === current) return
    current = next
    if (next === 'background') {
      generation++; away ??= now()
      if (!afterMs) authorized = false
    } else if (next === 'foreground' && away !== null) {
      const elapsed = now() - away
      if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed >= afterMs) authorized = false
      away = null
    }
    notify()
  })
  return {
    state, lock,
    subscribe(listener: (value: LockState) => void) {
      if (disposed) throw Error('应用锁已关闭。')
      listeners.add(listener); listener(state())
      return () => { listeners.delete(listener) }
    },
    /** 只在用户明确触发时调用；前台之外、宿主不可用或验证期间被锁定均不会开放内容。 */
    unlock(): Promise<Result<boolean>> {
      const fail = (reason: 'unavailable' | 'permission_denied' | 'cancelled' | 'execution_failed', message: string): Result<boolean> => ({ ok: false, reason, message })
      if (disposed || !subscription.ok || current !== 'foreground') return Promise.resolve(fail('unavailable', '请回到可观察的前台窗口重试。'))
      if (authorized) return Promise.resolve({ ok: true, value: true })
      if (pending) return pending
      const attempt = generation
      pending = Promise.resolve().then(verify).then((result): Result<boolean> => {
        if (disposed || generation !== attempt || current !== 'foreground') return fail('cancelled', '环境已变更，请重新验证。')
        if (!result.ok) return result
        if (result.value !== true) return fail('permission_denied', '身份未通过验证。')
        authorized = true; notify(); return { ok: true, value: true }
      }, (): Result<boolean> => fail('execution_failed', '身份验证暂不可用。')).finally(() => { pending = undefined })
      return pending
    },
    dispose() {
      if (disposed) return
      disposed = true; generation++; authorized = false
      if (subscription.ok) subscription.value()
      notify(); listeners.clear()
    },
  }
}
