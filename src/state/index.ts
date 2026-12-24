export type State<T> = {
  get(): T
  set(value: T | ((previous: T) => T)): T
  subscribe(listener: () => void): () => void
}
/** 轻量外部状态容器，供 React.useSyncExternalStore 或任意宿主订阅。值按不可变快照替换，不做神秘的全局持久化。 */
export function createState<T>(initial: T, notifyError: () => void = () => {}): State<T> {
  let value = initial,
    publishing = false,
    again = false
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(update) {
      const next = typeof update === 'function' ? (update as (v: T) => T)(value) : update
      if (Object.is(value, next)) return value
      value = next
      again = true
      if (publishing) return value
      publishing = true
      try {
        do {
          again = false
          for (const l of [...listeners])
            if (listeners.has(l))
              try {
                l()
              } catch {
                try {
                  notifyError()
                } catch {
                  /* 单个观察者不影响其他观察者 */
                }
              }
        } while (again)
      } finally {
        publishing = false
      }
      return value
    },
    subscribe(listener) {
      if (typeof listener !== 'function') throw Error('监听器须为函数。')
      const sub = () => listener()
      listeners.add(sub)
      return () => {
        listeners.delete(sub)
      }
    },
  }
}
/** 小型单应用的默认状态，SSR、多账号或多会话请分别创建实例。 */
export const state = createState<Readonly<Record<string, unknown>>>(Object.freeze({}))
