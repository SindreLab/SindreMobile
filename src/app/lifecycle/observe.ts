import { capabilityFailure, type Result } from '../../platform/capability.ts'

export type AppState = 'foreground' | 'background' | 'inactive' | 'unknown'
export type AppChange = { previous: AppState; state: AppState; resumed: boolean }
type Source = {
  platform: string
  read(): AppState
  listen(next: (state: AppState) => void): () => void
}

/** 同一观察器只上报状态变化。确认进入过后台，随后返回前台才是恢复。 */
export function createLifecycle(resolve: () => Source | undefined) {
  return {
    getState(): Result<AppState> {
      let platform = 'UNKNOWN'
      try {
        const source = resolve()
        if (source) {
          platform = source.platform
          return { ok: true, value: source.read() }
        }
      } catch {
        return capabilityFailure('app.lifecycle', platform, 'execution_failed', '无法读取应用状态。')
      }
      return capabilityFailure('app.lifecycle', platform, 'unsupported', '当前环境未提供应用状态。')
    },

    /** 例：lifecycle.onChange(({ resumed }) => { if (resumed) reload() }, { signal })。成功值是退订函数。 */
    onChange(listener: (event: AppChange) => void, { signal }: { signal?: AbortSignal } = {}): Result<() => void> {
      if (signal?.aborted) return { ok: false, reason: 'cancelled', message: '订阅已取消。' }
      let platform = 'UNKNOWN'
      let detach: (() => void) | undefined
      let stopped = false
      const stop = () => {
        if (stopped) return
        stopped = true
        signal?.removeEventListener('abort', stop)
        detach?.()
      }
      try {
        const source = resolve()
        if (!source) return capabilityFailure('app.lifecycle', platform, 'unsupported', '当前环境不支持监听应用状态。')
        platform = source.platform
        let previous = source.read()
        let wasInBackground = previous === 'background'
        detach = source.listen(state => {
          if (stopped || state === 'unknown' || state === previous) return
          const event = { previous, state, resumed: wasInBackground && state === 'foreground' }
          previous = state
          if (state === 'background') wasInBackground = true
          if (state === 'foreground') wasInBackground = false
          listener(event)
        })
        signal?.addEventListener('abort', stop, { once: true })
        if (signal?.aborted) {
          stop()
          return { ok: false, reason: 'cancelled', message: '订阅已取消。' }
        }
        return { ok: true, value: stop }
      } catch {
        stop()
        return capabilityFailure('app.lifecycle', platform, 'execution_failed', '无法建立应用状态监听。')
      }
    },
  }
}

export interface NativeStatePort {
  currentState: string | null
  addEventListener(kind: 'change', listener: (state: string) => void): { remove(): void }
}

/** RN inactive（例如控制中心）单独保留；未知或扩展状态不冒充前台。 */
export function fromNativeAppState(host: NativeStatePort) {
  const normalize = (state: string | null): AppState =>
    state === 'active' ? 'foreground' : state === 'inactive' || state === 'background' ? state : 'unknown'
  return createLifecycle(() => ({
    platform: 'RN', read: () => normalize(host.currentState),
    listen: next => {
      const token = host.addEventListener('change', state => next(normalize(state)))
      return () => token.remove()
    },
  }))
}
