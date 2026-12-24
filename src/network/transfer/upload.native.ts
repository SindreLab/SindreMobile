import { grantedFile, type ReadableFile } from '../../storage/file/expo-files.ts'
import { HttpError, validOperationKey } from '../response.ts'
import { TransferError, type Flight, type UploadOptions } from './task.ts'

// Expo 58 会把整个 multipart 正文装入内存，按实际读到的字节限制，而非相信提供程序报告的 size。
const limit = 8 * 1024 * 1024
const namePattern = /^[A-Za-z0-9_.-]{1,128}$/
async function readFile(file: ReadableFile, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const check = () => { if (signal.aborted) throw new TransferError('cancelled') }
  check()
  const input = file.open('r')
  try {
    const parts: Uint8Array[] = []
    let length = 0
    for (;;) {
      const count = Math.min(65536, limit + 1 - length)
      const part = await input.readBytes(count)
      check()
      if (!part.byteLength) break
      if (part.byteLength > count || length + part.byteLength > limit) throw new TransferError('invalid_input')
      parts.push(part); length += part.byteLength
    }
    const bytes = new Uint8Array(length)
    let offset = 0
    for (const chunk of parts) { bytes.set(chunk, offset); offset += chunk.byteLength }
    return bytes
  } finally { input.close() }
}

/** 用户选中的文件或本次会话已下载的文件方可上传；不重新解释不受信任的路径。 */
export function uploadFlight(url: string, options: UploadOptions, fetcher: typeof fetch): Flight<string> {
  const key = options.idempotencyKey
  if (!validOperationKey(key)) throw new TransferError('invalid_input')
  // expo/fetch 没有上传字节事件；不把读盘进度或服务端响应伪装成上传进度。
  if (options.onProgress || typeof FormData.prototype.get !== 'function') throw new TransferError('unsupported')
  const grant = grantedFile(options.file), field = options.field ?? 'file'
  if (!grant || typeof grant.file.open !== 'function' || typeof field !== 'string' || !namePattern.test(field)) throw new TransferError('invalid_input')
  const body = new FormData()
  let count = 0, units = 0
  for (const [name, value] of Object.entries(options.form ?? {})) {
    if (!namePattern.test(name) || name === field || typeof value !== 'string' || ++count > 32 || (units += value.length) > 16384)
      throw new TransferError('invalid_input')
    body.append(name, value)
  }
  const ctrl = new AbortController()
  const result = (async () => {
    // Expo 官方 FormData 支持文件对象的 bytes() 接口；这个适配器保留系统授予的句柄并执行大小限制。
    const part = { name: grant.name, type: 'application/octet-stream', bytes: () => readFile(grant.file, ctrl.signal) }
    body.append(field, part as unknown as Blob)
    if ((body.get(field) as unknown) !== part) {
      // 标准 FormData（例如测试宿主）只接受标准 Blob；仍由平台负责 multipart 编码。
      body.delete(field)
      body.append(field, new Blob([await part.bytes()], { type: part.type }), part.name)
    }
    if (ctrl.signal.aborted) throw new TransferError('cancelled')
    const response = await fetcher(url, { method: 'POST', headers: { 'Idempotency-Key': key }, body, signal: ctrl.signal,
      credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' })
    if (response.redirected) throw new TransferError('execution_failed')
    if (!response.ok) throw new HttpError(response.status)
    return response.text()
  })()
  return { result, abort: () => ctrl.abort() }
}
