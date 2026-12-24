import type Taro from '@tarojs/taro'
import { unwrap, validOperationKey } from '../response.ts'
import { TransferError, downloadName, type Progress, type Flight, type UploadOptions } from './task.ts'
import type { MobileFile } from '../../storage/file/index.ts'

type Weapp = Pick<typeof Taro, 'canIUse' | 'uploadFile' | 'downloadFile'>

/** 适配 Taro 官方任务的真实字节进度；结束时解绑，原始错误和文件路径不入日志。 */
export function wxUpload(api: Weapp, url: string, options: UploadOptions, timeout: number, progress?: Progress): Flight<string> {
  if (!api.canIUse?.('uploadFile')) throw new TransferError('unsupported')
  if (options.idempotencyKey !== undefined && !validOperationKey(options.idempotencyKey)) throw new TransferError('invalid_input')
  if (!options.file?.path) throw new TransferError('invalid_input')
  const task = api.uploadFile({ url, filePath: options.file.path, name: options.field ?? 'file', formData: options.form, timeout,
    ...(options.idempotencyKey === undefined ? {} : { header: { 'Idempotency-Key': options.idempotencyKey } }) })
  const update = (v: Taro.UploadTask.OnProgressUpdateCallbackResult) => progress?.(v.totalBytesSent, v.totalBytesExpectedToSend)
  if (progress) task.onProgressUpdate?.(update)
  return { result: task.then(r => unwrap({ statusCode: r.statusCode, data: r.data })), abort: () => task.abort(),
    release: () => { if (progress) task.offProgressUpdate?.(update) } }
}
export function wxDownload(api: Weapp, url: string, timeout: number, progress?: Progress): Flight<MobileFile> {
  if (!api.canIUse?.('downloadFile')) throw new TransferError('unsupported')
  const task = api.downloadFile({ url, timeout })
  const update = (v: Taro.DownloadTask.OnProgressUpdateCallbackResult) => progress?.(v.totalBytesWritten, v.totalBytesExpectedToWrite)
  if (progress) task.onProgressUpdate?.(update)
  return { result: task.then(r => {
    const path = unwrap({ statusCode: r.statusCode, data: r.tempFilePath })
    if (!path) throw new TransferError('execution_failed')
    return { path, name: downloadName(url) }
  }), abort: () => task.abort(), release: () => { if (progress) task.offProgressUpdate?.(update) } }
}
