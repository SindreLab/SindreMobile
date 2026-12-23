import { grantFile, type CacheFile, type ExpoFiles } from '../../storage/file/expo-files.ts'
import type { MobileFile } from '../../storage/file/picker.ts'
import { HttpError } from '../response.ts'
import { downloadName, TransferError, type Flight, type Progress } from './task.ts'

let sequence = 0
/** 匿名 HTTPS GET，分块写入私有缓存。URL/响应头只用于展示，不能决定落盘路径。 */
export function downloadFlight(url: string, fetcher: typeof fetch, fs: ExpoFiles, progress?: Progress): Flight<MobileFile> {
  const ctrl = new AbortController()
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let target: CacheFile | undefined
  let handle: ReturnType<CacheFile['open']> | undefined
  let owned = false, finished = false
  function discard() {
    if (owned) {
      try { target!.delete(); owned = false } catch { /* 原生清理失败只能由系统回收应用缓存。 */ }
    }
  }
  function check() {
    if (ctrl.signal.aborted) throw new TransferError('cancelled')
  }
  function abort() {
    ctrl.abort()
    if (reader) void reader.cancel().catch(() => {})
    // 结果已生成而公开任务尚未交付时，取消仍应丢弃本次缓存。
    if (finished) discard()
  }
  const result = (async () => {
    try {
      const response = await fetcher(url, { method: 'GET', credentials: 'omit', redirect: 'error',
        referrerPolicy: 'no-referrer', signal: ctrl.signal })
      check()
      if (response.redirected) throw new TransferError('execution_failed')
      if (!response.ok) throw new HttpError(response.status)
      // 未请求 Range，不能把部分内容当作完整下载。
      if (response.status === 206) throw new TransferError('execution_failed')
      const encoding = response.headers.get('content-encoding')?.toLowerCase()
      const length = response.headers.get('content-length')
      const parsed = length && /^\d+$/.test(length) ? Number(length) : undefined
      const total = (!encoding || encoding === 'identity') && Number.isSafeInteger(parsed) ? parsed : undefined
      reader = response.body?.getReader()
      if (!reader && response.status !== 204 && response.status !== 205 && total !== 0) throw new TransferError('execution_failed')
      // 私有内部名字仅用于区分任务，绝不接受服务端或输入文件名，也不覆盖已有文件。
      target = new fs.File(fs.Paths.cache, 'sindre-' + Date.now().toString(36) + '-' + (++sequence).toString(36)
        + '-' + Math.random().toString(36).slice(2) + '.tmp')
      target.create({ overwrite: false })
      owned = true
      let loaded = 0
      if (reader) {
        handle = target.open('w')
        for (;;) {
          const part = await reader.read()
          check()
          if (part.done) break
          if (!part.value.byteLength) continue
          await handle.writeBytes(part.value)
          check()
          loaded += part.value.byteLength
          if (total !== undefined && loaded > total) throw new TransferError('execution_failed')
          progress?.(loaded, total)
          check()
        }
        handle.close()
        handle = undefined
      }
      if (total !== undefined && total !== loaded) throw new TransferError('execution_failed')
      check()
      const value: MobileFile = { name: downloadName(url), path: target.uri, size: loaded }
      finished = true
      return grantFile(value, target)
    } finally {
      if (!finished) {
        abort()
        if (handle) try { handle.close() } catch { /* 仍尝试删除本次缓存。 */ }
        discard()
      }
      if (reader) try { reader.releaseLock() } catch { /* 原生流可能已经被中止。 */ }
    }
  })()
  return { result, abort }
}
