import type { MobileFile } from '../../storage/file/index.ts'
import { unwrap, validOperationKey } from '../response.ts'
import { TransferError, downloadName, type UploadOptions, type Flight, type Progress } from './task.ts'

/** 文件上传进度需使用 XHR；不会为 GET/POST 重试，或自行落盘。 */
export function webTransfer(url: string, timeout: number, progress: Progress | undefined, upload: UploadOptions): Flight<string>
export function webTransfer(url: string, timeout: number, progress?: Progress): Flight<MobileFile>
export function webTransfer(url: string, timeout: number, progress?: Progress, upload?: UploadOptions): Flight<string | MobileFile> {
  if (typeof XMLHttpRequest === 'undefined' || typeof Blob === 'undefined')
    throw new TransferError('unsupported')
  const xhr = new XMLHttpRequest()
  const result = new Promise<string | MobileFile>((resolve, reject) => {
    let body: FormData | null = null
    if (upload) {
      if (upload.idempotencyKey !== undefined && !validOperationKey(upload.idempotencyKey)) throw new TransferError('invalid_input')
      if (!(upload.file?.blob instanceof Blob)) throw new TransferError('invalid_input')
      body = new FormData()
      for (const [key, value] of Object.entries(upload.form ?? {})) body.append(key, value)
      body.append(upload.field ?? 'file', upload.file.blob, upload.file.name)
    }
    xhr.open(upload ? 'POST' : 'GET', url)
    if (upload?.idempotencyKey !== undefined) xhr.setRequestHeader('Idempotency-Key', upload.idempotencyKey)
    xhr.timeout = timeout
    xhr.withCredentials = false
    xhr.responseType = upload ? 'text' : 'blob'
    if (progress) (upload ? xhr.upload : xhr).onprogress = e => progress(e.loaded, e.lengthComputable ? e.total : undefined)
    xhr.onerror = () => reject(new TransferError('execution_failed'))
    xhr.ontimeout = () => reject(new TransferError('timeout'))
    xhr.onabort = () => reject(new TransferError('cancelled'))
    xhr.onload = () => {
      try {
        const response = unwrap({ statusCode: xhr.status, data: xhr.response })
        if (upload) resolve(String(response))
        else if (response instanceof Blob) resolve({ blob: response, name: downloadName(url), size: response.size })
        else throw new TransferError('execution_failed')
      } catch (error) { reject(error) }
    }
    xhr.send(body)
  })
  return { result, abort: () => xhr.abort(), release: () => {
    xhr.onload = xhr.onerror = xhr.ontimeout = xhr.onabort = xhr.onprogress = null
    if (xhr.upload) xhr.upload.onprogress = null
  } }
}
