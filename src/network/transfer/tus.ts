import { HttpError } from '../response.ts'
import { TransferError, type Flight, type Progress, type UploadOptions } from './task.ts'

type Reader = { readBytes(max: number): Promise<Uint8Array>; close(): void }
type Source = { size?: number; open(): Reader }
const version = '1.0.0'
const chunkSize = 256 * 1024
function integer(value: string | null) {
  if (value === null || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new TransferError('execution_failed')
  return Number(value)
}

/** 向后端预先分配的空 tus 1.0 资源发送分块；进度只用服务端已确认的字节偏移。 */
export function tusUpload(url: string, options: UploadOptions, source: Source, fetcher: typeof fetch, progress?: Progress): Flight<string> {
  if (options.field !== undefined || options.form !== undefined || options.idempotencyKey !== undefined)
    throw new TransferError('invalid_input')
  const ctrl = new AbortController()
  const check = () => { if (ctrl.signal.aborted) throw new TransferError('cancelled') }
  async function wire(method: 'HEAD' | 'PATCH', offset?: number, data?: Uint8Array<ArrayBuffer>) {
    check()
    const headers: Record<string, string> = { 'Tus-Resumable':version }
    if (method === 'PATCH') {
      headers['Content-Type'] = 'application/offset+octet-stream'
      headers['Upload-Offset'] = String(offset)
    }
    const response = await fetcher(url, { method, headers, body:data, credentials:'omit', redirect:'error',
      signal:ctrl.signal, referrerPolicy:'no-referrer', cache:'no-store' })
    check()
    if (response.redirected) throw new TransferError('execution_failed')
    if (!response.ok) throw new HttpError(response.status)
    if (response.headers.get('Tus-Resumable') !== version || (method === 'PATCH'
      ? response.status !== 204 : response.status !== 200 && response.status !== 204))
      throw new TransferError('execution_failed')
    return response.headers
  }
  const result = (async () => {
    const head = await wire('HEAD')
    const total = integer(head.get('Upload-Length'))
    // 无本地/远端内容身份绑定，绝不将新选文件追加到已写过的资源。
    if (integer(head.get('Upload-Offset')) !== 0 || (source.size !== undefined && source.size !== total))
      throw new TransferError('invalid_input')
    const file = source.open()
    try {
      let sent = 0
      do {
        const cap = Math.min(chunkSize, total-sent)
        const buf = new Uint8Array(cap)
        let filled = 0
        while (filled < cap) {
          const part = await file.readBytes(cap-filled); check()
          if (!part.byteLength || part.byteLength > cap-filled) throw new TransferError('invalid_input')
          buf.set(part,filled); filled+=part.byteLength
        }
        // 依实际 EOF 复核大小，防止长文件被当作短文件完整交付。
        if (sent+filled === total && (await file.readBytes(1)).byteLength !== 0) throw new TransferError('invalid_input')
        check()
        if (!filled) break
        const reply = await wire('PATCH',sent,buf)
        if (integer(reply.get('Upload-Offset')) !== sent+filled) throw new TransferError('execution_failed')
        sent+=filled
        progress?.(sent,total)
        check()
      } while (sent < total)
      return '' // tus PATCH 成功响应无正文；资源地址即调用方传入的 URL。
    } finally { file.close() }
  })()
  return {result,abort:()=>ctrl.abort()}
}

/** 浏览器仅打开调用方已选定的 Blob；不按文件路径或名字读取其他文件。 */
export function blobSource(value?: Blob): Source {
  if (typeof Blob === 'undefined' || !(value instanceof Blob)) throw new TransferError('invalid_input')
  return {size:value.size,open(){
    let offset=0
    return {async readBytes(max) {
      const end=Math.min(value.size,offset+max)
      const data=new Uint8Array(await value.slice(offset,end).arrayBuffer()); offset=end; return data
    },close(){}}
  }}
}
