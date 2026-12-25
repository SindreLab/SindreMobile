import type { ContinuousScanOptions } from './access.ts'
import { CameraIssue, type ScanKind } from './scan.ts'
import type { Reason } from '../../platform/capability.ts'

export type ScanFrame = { id: number; kind: ScanKind; continuous?: boolean }
type Streaming = {
  onCode: (value: string) => void | Promise<void>
  delay: number
  signal?: AbortSignal
  abort?: () => void
  recent: Map<string, number>
  count: number
  pending: boolean
  finishing: boolean
}

/** 可见扫码会话：复用原生与小程序的去重、背压、取消及旧事件隔离，不持有相机或存储识别结果。 */
export function createScanView(
  show: (frame: ScanFrame | null) => void,
  foreground: () => boolean,
  authorize: (current: () => boolean) => Promise<void>,
  supports: (kind: ScanKind, type: string) => boolean,
) {
  let alive = true, id = 0
  let active:
    | {
        frame: ScanFrame
        resolve: (r: string) => void
        reject: (e: unknown) => void
        visible: boolean
        stream?: Streaming
      }
    | undefined
  function check() {
    if (!alive) throw new CameraIssue('cancelled')
    if (!foreground()) throw new CameraIssue('unavailable')
  }
  function close(
    frame: ScanFrame | undefined,
    value?: string,
    cause: unknown = new CameraIssue('cancelled'),
  ) {
    if (!frame || !active || frame !== active.frame) return
    const request = active
    active = undefined
    if (alive && request.visible) show(null)
    request.stream?.signal?.removeEventListener('abort', request.stream.abort!)
    if (value !== undefined) request.resolve(value)
    else request.reject(cause)
  }
  function start(kind: ScanKind, stream?: Streaming) {
    if (active) throw new CameraIssue('unavailable')
    check()
    const frame: ScanFrame = { id: ++id, kind, ...(stream ? { continuous: true } : {}) }
    return new Promise<string>((resolve, reject) => {
      active = { frame, resolve, reject, visible: false, stream }
      if (stream?.signal) {
        stream.abort = () => close(frame)
        stream.signal.addEventListener('abort', stream.abort, { once: true })
        if (stream.signal.aborted) {
          close(frame)
          return
        }
      }
      authorize(() => active?.frame === frame)
        .then(() => {
          if (active?.frame !== frame) return
          active.visible = true
          show(frame)
        })
        .catch((e) => close(frame, undefined, e))
    })
  }
  return {
    scan: async (kind: ScanKind) => ({ result: await start(kind) }),
    scanContinuous: async (onCode: (value: string) => void | Promise<void>, options: ContinuousScanOptions) => ({
      count: Number(
        await start(options.kind ?? 'qr', {
          onCode,
          delay: options.repeatDelayMs ?? 1200,
          signal: options.signal,
          recent: new Map(),
          count: 0,
          pending: false,
          finishing: false,
        }),
      ),
    }),
    decode(frame: ScanFrame, type: string, data: string) {
      if (typeof data !== 'string' || !data.length) return
      const run = active
      if (!run || run.frame !== frame || !run.visible || !foreground() || !supports(frame.kind, type)) return
      if (!run.stream) {
        close(frame, data)
        return
      }
      const stream = run.stream,
        now = Date.now(),
        previous = stream.recent.get(data)
      if (stream.pending || stream.finishing || (previous !== undefined && now - previous < stream.delay))
        return
      stream.recent.set(data, now)
      if (stream.recent.size > 256) stream.recent.delete(stream.recent.keys().next().value!)
      stream.pending = true
      stream.count++
      Promise.resolve()
        .then(() => {
          if (active !== run) throw new CameraIssue('cancelled')
          return stream.onCode(data)
        })
        .then(() => {
          if (active !== run) return
          stream.pending = false
          if (stream.finishing) close(frame, String(stream.count))
        })
        .catch((e) =>
          close(frame, undefined, e instanceof CameraIssue ? e : new CameraIssue('execution_failed')),
        )
    },
    finish(frame: ScanFrame) {
      if (active?.frame !== frame || !active.stream) return
      active.stream.finishing = true
      if (!active.stream.pending) close(frame, String(active.stream.count))
    },
    cancel(frame: ScanFrame) {
      close(frame)
    },
    failed(frame: ScanFrame, reason: Reason = 'unavailable') {
      close(frame, undefined, new CameraIssue(reason))
    },
    visibility(state: string) {
      if (state === 'background' || (active?.visible && state !== 'active')) close(active?.frame)
    },
    dispose() {
      alive = false
      close(active?.frame)
    },
  }
}
