import { NativeIssue, optional } from '../../platform/wechat.ts'

type Manager = {
  isTaskDefined(name: string): boolean
  isTaskRegisteredAsync(name: string): Promise<boolean>
  defineTask(name: string, worker: (ctx: unknown) => Promise<unknown>): void
}
type Jobs = {
  getStatusAsync(): Promise<number>
  registerTaskAsync(name: string, o: { minimumInterval: number }): Promise<void>
  unregisterTaskAsync(name: string): Promise<void>
}
export type BackgroundHost = { taskManager: Manager; backgroundTask: Jobs; platform: 'android' | 'ios' }
let host: BackgroundHost | undefined
const prefix = 'sindre.mobile.job.'
const name = (id: string) => {
  if (typeof id !== 'string' || !/^[A-Za-z][\w.-]{0,100}$/.test(id))
    throw new NativeIssue('execution_failed', '任务名应为字母、数字或 ._-。')
  return prefix + id
}
const get = () => {
  if (!host) throw new NativeIssue('unsupported', '没有可持久调度的原生后台任务宿主。')
  return host
}
const context = () => ({ platform: host?.platform ?? 'unknown' })
/** 仅在原生 App 的入口绑定 expo-task-manager 和 expo-background-task；不在页面隐式启动。 */
export function setExpoBackgroundHost(value?: BackgroundHost) {
  host = value
}
export const background = {
  /** 在应用顶层调用 background.define('sync',worker)，供系统重新拉起进程后找到同名代码。 */
  define(id: string, run: () => void | Promise<void>) {
    try {
      const h = get(),
        key = name(id)
      if (typeof run !== 'function') throw new NativeIssue('execution_failed', '缺少后台任务函数。')
      if (h.taskManager.isTaskDefined(key)) return { ok: true as const, value: false }
      h.taskManager.defineTask(key, async (ctx) => {
        if (ctx && typeof ctx === 'object' && 'error' in ctx && ctx.error) return 2
        try {
          await run()
          return 1
        } catch {
          return 2
        }
      })
      return { ok: true as const, value: true }
    } catch (e) {
      return {
        ok: false as const,
        reason: e instanceof NativeIssue ? e.reason : ('execution_failed' as const),
        message: '无法注册后台任务。',
      }
    }
  },
  /** 例如 background.schedule('sync',{minimumMinutes:30})。系统决定实际运行时间，不保证每次触发。 */
  schedule(id: string, { minimumMinutes = 15 }: { minimumMinutes?: number } = {}) {
    return optional('background.schedule', context(), async () => {
      const h = get(),
        key = name(id)
      if (!Number.isSafeInteger(minimumMinutes) || minimumMinutes < 15 || minimumMinutes > 2147483647)
        throw new NativeIssue('execution_failed', '后台任务至少间隔 15 分钟，且须为系统支持的整数。')
      if (!h.taskManager.isTaskDefined(key))
        throw new NativeIssue('unavailable', '请在应用顶层先定义这一任务。')
      if ((await h.backgroundTask.getStatusAsync()) !== 2)
        throw new NativeIssue('unavailable', '系统当前不允许后台任务。')
      await h.backgroundTask.registerTaskAsync(key, { minimumInterval: minimumMinutes })
      if (!(await h.taskManager.isTaskRegisteredAsync(key)))
        throw new NativeIssue('unavailable', '系统未登记后台任务。')
      return { id, minimumMinutes, exact: false as const }
    })
  },
  cancel(id: string) {
    return optional('background.cancel', context(), async () => {
      const h = get(),
        key = name(id)
      if (!(await h.taskManager.isTaskRegisteredAsync(key))) return false
      await h.backgroundTask.unregisterTaskAsync(key)
      return true
    })
  },
}
