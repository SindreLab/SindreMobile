import { NativeIssue, optional } from '../platform/wechat.ts'
import type { AppState, AppChange } from '../app/lifecycle/observe.ts'
import type { Result } from '../platform/capability.ts'
import type { MobileFile } from '../storage/file/reference.ts'

export type Point = { x: number; y: number }
export type Bounds = Point & { width: number; height: number }
export type ActionTarget = string | Point
type Action<T = void> = (value: T, signal: AbortSignal) => void | Promise<void>
/** 只将自己的业务控件主动注册进来，不搜索设备、密码框或系统窗口。 */
export type AutomationControl = {
  id: string
  text?: string
  bounds?: () => Bounds
  tap?: Action
  doubleTap?: Action
  longPress?: Action
  swipe?: Action<{ from: Point; to: Point; durationMs: number }>
  scroll?: Action<{ x: number; y: number }>
  input?: Action<string>
}
export type AutomationScope = {
  back?: Action
  home?: Action
  /** 只接应用自身明确可分享的视图；不接系统静默截屏。 */
  screenshot?: (signal: AbortSignal) => Promise<MobileFile>
}
export type AutomationOptions = {
  /** 在应用明确显示用途、范围和停止方式，等待用户确认。 */
  confirm: () => boolean | Promise<boolean>
  /** 更新应用中常驻的运行标记、停止按钮；必须提供。 */
  onState: (running: boolean) => void
  timeoutMs?: number
}
type Lifecycle = {
  getState(): Result<AppState>
  onChange(fn: (event: AppChange) => void): Result<() => void>
}
type Driver = {
  lifecycle: Lifecycle
  openApp(id: string): Promise<Result<'presented'>>
}
function bad(message: string): never {
  throw new NativeIssue('execution_failed', message)
}
function missing(message: string): never {
  throw new NativeIssue('unsupported', message)
}
function point(p: Point): boolean {
  return Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y))
}
function inside(p: Point, b: Bounds): boolean {
  return (
    point(b) &&
    Number.isFinite(b.width) &&
    b.width > 0 &&
    Number.isFinite(b.height) &&
    b.height > 0 &&
    p.x >= b.x &&
    p.x <= b.x + b.width &&
    p.y >= b.y &&
    p.y <= b.y + b.height
  )
}
export function createAutomation(driver: Driver) {
  const controls = new Map<string, AutomationControl>()
  let scope: AutomationScope = {},
    session:
      | {
          controller: AbortController
          close: () => void
          timer: ReturnType<typeof setTimeout>
          notify: AutomationOptions['onState']
        }
      | undefined
  let pending: AbortController | undefined,
    busy = false
  const call = <T>(api: string, fn: () => Promise<T>) =>
    optional('automation.' + api, { platform: 'application' }, fn)
  function foreground() {
    const s = driver.lifecycle.getState()
    if (!s.ok || s.value !== 'foreground')
      throw new NativeIssue('unavailable', '仅在可确认前台的本应用内运行辅助操作。')
  }
  function stop() {
    pending?.abort()
    pending = undefined
    const s = session
    session = undefined
    if (!s) return
    s.controller.abort()
    clearTimeout(s.timer)
    try {
      s.close()
    } catch {
    } finally {
      try {
        s.notify(false)
      } catch {}
    }
  }
  function requireActive() {
    if (!session || session.controller.signal.aborted)
      throw new NativeIssue('permission_denied', '请先由用户开启本应用辅助操作。')
    try {
      foreground()
    } catch (error) {
      stop()
      throw error
    }
    return session
  }
  function get(target: ActionTarget) {
    if (typeof target === 'string') {
      const c = controls.get(target)
      if (!c) throw new NativeIssue('unavailable', '当前页面没有注册该控件。')
      return c
    }
    if (!point(target)) return bad('坐标无效。')
    const hits = [...controls.values()].filter((c) => c.bounds && inside(target, c.bounds()))
    if (hits.length !== 1) throw new NativeIssue('unavailable', '没有唯一的已注册控件，请使用明确的控件 ID。')
    return hits[0]!
  }
  function doAction<T>(name: string, fn: (signal: AbortSignal) => T | Promise<T>) {
    return call(name, async () => {
      const s = requireActive()
      if (busy) throw new NativeIssue('unavailable', '上一项操作尚未结束。')
      busy = true
      try {
        const v = await fn(s.controller.signal)
        if (s.controller.signal.aborted || session !== s) throw new NativeIssue('cancelled')
        return v
      } finally {
        busy = false
      }
    })
  }
  const use = (target: ActionTarget, which: 'tap' | 'doubleTap' | 'longPress') =>
    doAction(which, async (signal) => {
      const c = get(target),
        action = c[which]
      if (!action) return missing('这个控件未注册该交互。')
      await action(undefined, signal)
    })
  return {
    /** 页面挂载时注册自身控件，卸载时调用返回的清理函数。 */
    register(control: AutomationControl) {
      if (!control || typeof control.id !== 'string' || !control.id.trim() || controls.has(control.id))
        return bad('请提供当前页面唯一的控件 ID。')
      const owned = { ...control }
      controls.set(owned.id, owned)
      return () => {
        if (controls.get(owned.id) === owned) controls.delete(owned.id)
      }
    },
    /** 可选页面导航及自身视图采集，不提供全局系统动作。 */
    configure(next: AutomationScope = {}) {
      const owned = { ...next }
      scope = owned
      return () => {
        if (scope === owned) scope = {}
      }
    },
    /** 用户点击启用，拒绝时直接结束；切后台、超时或停止立即结束。 */
    enable(options: AutomationOptions) {
      return call('enable', async () => {
        if (session || pending || busy) throw new NativeIssue('unavailable', '已有辅助会话或操作尚未结束。')
        if (!options || typeof options.confirm !== 'function' || typeof options.onState !== 'function')
          return bad('需要用户明确确认及可见运行状态。')
        const timeout = options.timeoutMs ?? 300_000
        if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 3_600_000)
          return bad('会话时间应为 1000～3600000 毫秒。')
        foreground()
        const controller = new AbortController()
        pending = controller
        try {
          if ((await options.confirm()) !== true) throw new NativeIssue('cancelled')
          if (controller.signal.aborted) throw new NativeIssue('cancelled')
          foreground()
          const l = driver.lifecycle.onChange((e) => {
            if (e.state !== 'foreground') stop()
          })
          if (!l.ok) throw new NativeIssue(l.reason, '无法建立前后台停止监听。')
          if (controller.signal.aborted) {
            l.value()
            throw new NativeIssue('cancelled')
          }
          session = {
            controller,
            close: l.value,
            timer: setTimeout(() => stop(), timeout),
            notify: options.onState,
          }
          try {
            options.onState(true)
          } catch (error) {
            stop()
            throw error
          }
          return true
        } finally {
          if (pending === controller) pending = undefined
        }
      })
    },
    isEnabled() {
      return Boolean(session && !session.controller.signal.aborted)
    },
    stop,
    tap: (target: ActionTarget) => use(target, 'tap'),
    doubleTap: (target: ActionTarget) => use(target, 'doubleTap'),
    longPress: (target: ActionTarget) => use(target, 'longPress'),
    swipe: (target: ActionTarget, from: Point, to: Point, durationMs = 250) =>
      doAction('swipe', async (signal) => {
        if (!point(from) || !point(to) || !Number.isFinite(durationMs) || durationMs < 1)
          return bad('手势坐标或时长无效。')
        const action = get(target).swipe
        if (!action) return missing('该控件未注册滑动。')
        await action({ from, to, durationMs }, signal)
      }),
    scroll: (target: ActionTarget, delta: { x: number; y: number }) =>
      doAction('scroll', async (signal) => {
        if (!point(delta)) return bad('滚动距离无效。')
        const action = get(target).scroll
        if (!action) return missing('该控件未注册滚动。')
        await action(delta, signal)
      }),
    find: (query: string) =>
      doAction('find', async () => {
        if (typeof query !== 'string' || !query.trim()) return bad('请输入控件 ID 或显示文字。')
        return [...controls.values()]
          .filter((c) => c.id === query || c.text === query)
          .map((c) => ({ id: c.id, text: c.text }))
      }),
    tapText: (label: string) =>
      doAction('tapText', async (signal) => {
        if (typeof label !== 'string' || !label.trim()) return bad('请输入显示文字。')
        const found = [...controls.values()].filter((c) => c.text === label)
        if (found.length !== 1) throw new NativeIssue('unavailable', '没有唯一的已注册文字控件。')
        if (!found[0]!.tap) return missing('该控件未注册点击。')
        await found[0]!.tap(undefined, signal)
      }),
    input: (id: string, text: string) =>
      doAction('input', async (signal) => {
        if (typeof text !== 'string') return bad('请输入文字。')
        const action = get(id).input
        if (!action) return missing('该控件未注册普通内容输入。')
        await action(text, signal)
      }),
    back: () =>
      doAction('back', async (signal) => {
        if (!scope.back) return missing('未配置应用内部返回。')
        await scope.back(undefined, signal)
      }),
    home: () =>
      doAction('home', async (signal) => {
        if (!scope.home) return missing('未配置应用主页。')
        await scope.home(undefined, signal)
      }),
    screenshot: () =>
      doAction('screenshot', async (signal) => {
        if (!scope.screenshot) return missing('未提供自己的可采集视图，不读取系统屏幕。')
        const f = await scope.screenshot(signal)
        if (
          !f ||
          typeof f.name !== 'string' ||
          !f.name ||
          (!f.blob && (typeof f.path !== 'string' || !f.path.trim()))
        )
          return bad('未取得应用视图文件。')
        return f
      }),
    openApp: (id: string) =>
      call('openApp', async () => {
        requireActive()
        if (busy) throw new NativeIssue('unavailable', '上一项操作尚未结束。')
        busy = true
        try {
          const r = await driver.openApp(id)
          if (!r.ok) throw new NativeIssue(r.reason, r.message)
          stop()
          return r.value // 只表示交给系统，不承诺目标启动完成。
        } finally {
          busy = false
        }
      }),
  }
}
