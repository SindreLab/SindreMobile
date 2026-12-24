import { HttpError } from '../response.ts'
import type { MobileFile } from '../../storage/file/reference.ts'

export type TransferProgress = { loaded: number; total?: number; percent?: number }
export type TransferOptions = {
  timeout?: number
  signal?: AbortSignal
  onProgress?: (progress: TransferProgress) => void
}
export type UploadOptions = TransferOptions & { file: MobileFile; protocol?: 'multipart' | 'tus'; idempotencyKey?: string; field?: string; form?: Record<string, string> }
export type TransferTask<T> = Promise<T> & { cancel(): void }

const hints = {
  unsupported: '当前平台不支持此项文件传输。',
  invalid_input: '请检查 HTTPS 地址、文件及传输参数。',
  timeout: '文件传输超时。',
  cancelled: '已取消文件传输。',
  execution_failed: '文件传输失败，请检查网络或平台域名配置。',
} as const
export class TransferError extends Error {
  readonly reason: keyof typeof hints
  constructor(reason: keyof typeof hints) { super(hints[reason]); this.name = 'TransferError'; this.reason = reason }
}
export type Progress = (loaded: number, total?: number) => void
export type Flight<T> = { result: PromiseLike<T>; abort(): void; release?(): void }

/** 共用既有 HttpError，跨端统一任务生命周期；旧小程序无 AbortController 也可 task.cancel()。 */
export function runTransfer<T>(url: string, options: TransferOptions,
  start: (timeout: number, progress?: Progress) => Flight<T>): TransferTask<T> {
  let cancel = () => {}
  const promise = new Promise<T>((resolve, reject) => {
    const timeout = options.timeout ?? 60000
    const host = typeof url === 'string' && /^https:\/\/([^/?#]+)(?:[/?#].*)?$/i.exec(url)?.[1]
    if (!host || /[@]/.test(host) || /[\\\s\u0000-\u001f\u007f]/.test(url) || !Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2147483647)
      throw new TransferError('invalid_input')
    if (options.signal?.aborted) throw new TransferError('cancelled')
    let done = false
    let flight: Flight<T> | undefined
    let timer: ReturnType<typeof setTimeout>
    const release = () => {
      done = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', cancel)
      cancel = () => {}
      const active = flight
      flight = undefined
      try { active?.release?.() } catch { /* 旧运行时可能不支持解绑，任务仍须结束。 */ }
      return active
    }
    const stop = (reason: 'timeout' | 'cancelled' | 'execution_failed') => {
      if (done) return
      const active = release()
      try { active?.abort() } catch { /* 取消与平台原始错误分开。 */ }
      reject(new TransferError(reason))
    }
    cancel = () => stop('cancelled')
    timer = setTimeout(() => stop('timeout'), timeout)
    options.signal?.addEventListener('abort', cancel, { once: true })
    const onError = (error: unknown) => {
      if (done) return
      release()
      if (error instanceof HttpError || error instanceof TransferError) { reject(error); return }
      const text = error && typeof error === 'object' && 'errMsg' in error ? String(error.errMsg) : ''
      reject(new TransferError(/time[ -]?out/i.test(text) ? 'timeout'
        : /abort|cancel/i.test(text) ? 'cancelled' : 'execution_failed'))
    }
    try {
      const active = start(timeout, options.onProgress ? (loaded, rawTotal) => {
        if (done || !Number.isFinite(loaded) || loaded < 0) return
        const total = rawTotal && rawTotal > 0 && Number.isFinite(rawTotal) ? rawTotal : undefined
        try { options.onProgress?.(total ? { loaded, total, percent: Math.min(100, loaded * 100 / total) } : { loaded }) }
        catch { stop('execution_failed') }
      } : undefined)
      if (done) {
        // 平台可能在注册进度时同步通知，观察者此时也可能取消。
        active.result.then(() => {}, () => {})
        try { active.release?.() } finally { active.abort() }
        return
      }
      flight = active
      flight.result.then(value => { if (!done) { release(); resolve(value) } }, onError)
    } catch (error) { onError(error) }
  })
  return Object.assign(promise, { cancel: () => cancel() })
}

/** 仅用地址路径推导显示名，不把查询参数或目录当文件名。使用者可自行重命名。 */
export const downloadName = (url: string) => url.replace(/^https:\/\/[^/?#]+/i, '').split(/[?#]/, 1)[0].split('/').pop() || 'download'
