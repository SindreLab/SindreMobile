import { createLifecycle, type AppState } from './observe.ts'
export type { AppState, AppChange } from './observe.ts'

interface WxAppEvents {
  onAppShow(fn: () => void): void
  offAppShow(fn: () => void): void
  onAppHide(fn: () => void): void
  offAppHide(fn: () => void): void
}
declare const wx: Partial<WxAppEvents> | undefined
const wxStates = new WeakMap<WxAppEvents, { count: number; state: AppState }>()

/** 应用级事件：小程序不用页面 onHide/onShow；浏览器不用 window blur/focus。 */
export const lifecycle = createLifecycle(() => {
  if (typeof wx !== 'undefined' && typeof wx.onAppShow === 'function') {
    if ([wx.offAppShow, wx.onAppHide, wx.offAppHide].some(fn => typeof fn !== 'function')) return undefined
    const app = wx as WxAppEvents
    return {
      platform: 'WEAPP',
      // 只有至少一个有效订阅时才能维持可信快照；不能在退订后返回陈旧事件。
      read: () => wxStates.get(app)?.state ?? 'unknown',
      listen: next => {
        const observed = wxStates.get(app) ?? { count: 0, state: 'unknown' as AppState }
        const emit = (state: AppState) => { observed.state = state; next(state) }
        const show = () => emit('foreground'), hide = () => emit('background')
        let showAttached = false
        const release = () => { if (--observed.count === 0) wxStates.delete(app) }
        observed.count++
        wxStates.set(app, observed)
        try {
          app.onAppShow(show); showAttached = true
          app.onAppHide(hide)
        } catch (error) {
          try { if (showAttached) app.offAppShow(show) } finally { release() }
          throw error
        }
        return () => {
          try { try { app.offAppShow(show) } finally { app.offAppHide(hide) } }
          finally { release() }
        }
      },
    }
  }
  if (typeof document !== 'undefined' && typeof document.visibilityState === 'string') {
    const doc = document
    const read = (): AppState => doc.visibilityState === 'visible' ? 'foreground'
      : doc.visibilityState === 'hidden' ? 'background' : 'unknown'
    return { platform: 'H5', read, listen: next => {
      const changed = () => next(read())
      doc.addEventListener('visibilitychange', changed)
      return () => doc.removeEventListener('visibilitychange', changed)
    } }
  }
  return undefined
})
