import { NativeIssue } from '../../platform/wechat.ts'

export type TimerSnapshot = { version: 1; deadline: number }
export type Countdown = {
  remaining(): number
  snapshot(): TimerSnapshot
  subscribe(
    update: (remainingMs: number) => void,
    options?: { intervalMs?: number; signal?: AbortSignal },
  ): () => void
  stop(): void
}
const latestDate = 8640000000000000
function countdownAt(deadline: number): Countdown {
  if (!Number.isSafeInteger(deadline) || deadline < 0 || deadline > latestDate)
    throw new NativeIssue('execution_failed', '无效的倒计时截止时间。')
  let stopped = false
  const cancels = new Set<() => void>()
  const left = () => (stopped ? 0 : Math.max(0, deadline - Date.now()))
  return {
    remaining: left,
    snapshot: () => ({ version: 1, deadline: stopped ? 0 : deadline }),
    subscribe(update, { intervalMs = 1000, signal } = {}) {
      if (
        typeof update !== 'function' ||
        !Number.isSafeInteger(intervalMs) ||
        intervalMs < 50 ||
        intervalMs > 60000
      )
        throw new NativeIssue('execution_failed', '刷新间隔须为 50 至 60000 毫秒。')
      let handle: ReturnType<typeof setTimeout> | undefined,
        removed = false
      const remove = () => {
        if (removed) return
        removed = true
        clearTimeout(handle)
        cancels.delete(remove)
        signal?.removeEventListener('abort', remove)
      }
      const tick = () => {
        if (removed) return
        const ms = left()
        try {
          update(ms)
        } catch (e) {
          remove()
          throw e
        }
        if (ms === 0 || removed) remove()
        else handle = setTimeout(tick, Math.min(intervalMs, ms))
      }
      if (signal?.aborted) return remove
      cancels.add(remove)
      signal?.addEventListener('abort', remove, { once: true })
      tick()
      return remove
    },
    stop() {
      if (stopped) return
      stopped = true
      for (const remove of [...cancels]) remove()
    },
  }
}
/** 例如 const t = timer.countdown(60)；使用目标时间，不靠后台 JS 累加秒数。 */
function countdown(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds * 1000 > latestDate - Date.now())
    throw new NativeIssue('execution_failed', '时长必须为非负的有限秒数，且在日期可表示范围内。')
  return countdownAt(Date.now() + Math.round(seconds * 1000))
}
export const timer = {
  countdown,
  start: countdown,
  /** 示例：timer.restore(savedSnapshot)。快照由业务选择是否保存；过期立即返回 0，没有后台响铃。 */
  restore(value: TimerSnapshot) {
    if (!value || value.version !== 1) throw new NativeIssue('execution_failed', '不支持的计时快照。')
    return countdownAt(value.deadline)
  },
}
