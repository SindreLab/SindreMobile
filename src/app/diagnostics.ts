export type LogLevel = 'info' | 'warn' | 'error'
export type Numbers = Readonly<{ count?: number; durationMs?: number; status?: number }>
export type Diagnostic = Readonly<{
  event: string
  level: LogLevel
  at: number
  count?: number
  durationMs?: number
  status?: number
}>
const builtins = [
  'app.ready',
  'app.route',
  'app.render-failure',
  'app.runtime-error',
  'app.unhandled-rejection',
  'app.reported-error',
  'app.unknown',
]
/** 只接受代码中登记的事件 + 数字；不收原始错误、消息、路由参数、URL、凭据或医疗内容。默认只在内存，不上传。 */
export function createLogger({
  events = [],
  limit = 40,
  write,
  now = Date.now,
}: {
  events?: readonly string[]
  limit?: number
  write?: (entry: Diagnostic) => void
  now?: () => number
} = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 300) throw Error('日志上限须在 1 至 300 条之间。')
  const codes = new Set(builtins)
  for (const code of events) {
    if (!/^[a-z][a-z0-9_.-]{0,59}$/.test(code)) throw Error('请注册稳定的事件代码。')
    codes.add(code)
  }
  let entries: Diagnostic[] = []
  function put(level: LogLevel, code: string, n: Numbers = {}) {
    const entry: {
      event: string
      level: LogLevel
      at: number
      count?: number
      durationMs?: number
      status?: number
    } = { event: codes.has(code) ? code : 'app.unknown', level, at: now() }
    for (const k of ['count', 'durationMs', 'status'] as const) {
      const a = n?.[k]
      if (typeof a === 'number' && Number.isSafeInteger(a) && a >= 0 && a <= 2147483647) entry[k] = a
    }
    const sealed = Object.freeze(entry)
    entries = [...entries, sealed].slice(-limit)
    try {
      write?.(sealed)
    } catch {
      /* 外部日志通道失败不妨碍应用使用。 */
    }
    return sealed
  }
  return {
    info: (event: string, n?: Numbers) => put('info', event, n),
    warn: (event: string, n?: Numbers) => put('warn', event, n),
    error: (event: string, n?: Numbers) => put('error', event, n),
    getEntries: () => Object.freeze([...entries]),
    clear() {
      entries = []
    },
  }
}
export const logger = createLogger()
export type ErrorKind = 'render' | 'runtime' | 'rejection' | 'reported'
export type CrashReport = Readonly<{ kind: ErrorKind; at: number; event: string }>
type ErrorHost = { listen: (report: (kind: ErrorKind) => void) => () => void }
const errorCodes: Record<ErrorKind, string> = {
  render: 'app.render-failure',
  runtime: 'app.runtime-error',
  rejection: 'app.unhandled-rejection',
  reported: 'app.reported-error',
}
/** 平台只上报类别，原始异常不进入此缓冲区；原生进程被操作系统终止不能只靠 JavaScript 拦截。 */
export function createAppErrors({
  log = logger,
  host,
  save,
}: {
  log?: ReturnType<typeof createLogger>
  host?: ErrorHost
  save?: (report: CrashReport) => void | Promise<void>
} = {}) {
  let last: CrashReport | null = null,
    stop: (() => void) | null = null
  const listeners = new Set<(v: CrashReport) => void>()
  function report(kind: ErrorKind = 'reported') {
    if (!Object.hasOwn(errorCodes, kind)) kind = 'reported'
    const entry = log.error(errorCodes[kind])
    last = Object.freeze({ kind, at: entry.at, event: entry.event })
    const sample = last
    for (const cb of [...listeners])
      try {
        cb(sample)
      } catch {
        /* 独立监听器。 */
      }
    if (save)
      try {
        void Promise.resolve(save(sample)).catch(() => {})
      } catch {
        /* 宿主留存是可选项。 */
      }
    return sample
  }
  return {
    report,
    getCrashReport: () => last,
    clear() {
      last = null
    },
    onError(listener: (sample: CrashReport) => void) {
      const cb = (v: CrashReport) => listener(v)
      listeners.add(cb)
      if (!stop && host)
        try {
          stop = host.listen(report)
        } catch {
          /* 始终可用手工 report 与 ErrorBoundary。 */
        }
      let active = true
      return () => {
        if (!active) return
        active = false
        listeners.delete(cb)
        if (!listeners.size && stop) {
          const off = stop
          stop = null
          try {
            off()
          } catch {}
        }
      }
    },
  }
}
/** 只在运行时提供成对订阅与解绑时安装。不会读取 window.event.error 或替换系统默认的异常处理。 */
export function webErrorHost(): ErrorHost {
  return {
    listen(report) {
      const w = typeof window !== 'undefined' ? window : undefined
      if (w && typeof w.addEventListener === 'function' && typeof w.removeEventListener === 'function') {
        const err = () => report('runtime'),
          rejection = () => report('rejection')
        w.addEventListener('error', err)
        w.addEventListener('unhandledrejection', rejection)
        return () => {
          w.removeEventListener('error', err)
          w.removeEventListener('unhandledrejection', rejection)
        }
      }
      type W = {
        onError?: (f: () => void) => void
        offError?: (f: () => void) => void
        onUnhandledRejection?: (f: () => void) => void
        offUnhandledRejection?: (f: () => void) => void
      }
      const wx = (globalThis as typeof globalThis & { wx?: W }).wx,
        off: (() => void)[] = []
      if (wx?.onError && wx.offError) {
        const f = () => report('runtime')
        wx.onError(f)
        off.push(() => wx.offError!(f))
      }
      if (wx?.onUnhandledRejection && wx.offUnhandledRejection) {
        const f = () => report('rejection')
        wx.onUnhandledRejection(f)
        off.push(() => wx.offUnhandledRejection!(f))
      }
      return () => off.forEach((f) => f())
    },
  }
}
export const app = createAppErrors({ host: webErrorHost() })
