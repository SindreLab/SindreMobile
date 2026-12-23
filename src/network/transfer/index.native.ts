import { loadExpoFiles } from '../../storage/file/expo-files.ts'
import type { MobileFile } from '../../storage/file/picker.ts'
import { loadExpoFetch } from '../http/expo-fetch.ts'
import { downloadFlight } from './download.native.ts'
import { runTransfer, TransferError, type TransferOptions, type TransferTask, type UploadOptions } from './task.ts'
export { TransferError } from './task.ts'
export type { TransferOptions, TransferProgress, TransferTask, UploadOptions } from './task.ts'

function unavailable<T>(): TransferTask<T> {
  return Object.assign(Promise.reject<T>(new TransferError('unsupported')), { cancel() {} })
}
/** 原生写传输尚不能排除自动重放，不读取文件或表单。 */
export function upload(_url: string, _options: UploadOptions): TransferTask<string> { return unavailable() }
/** 例：const task = http.download(url); await task 得到临时 path，也可 task.cancel()。 */
export function download(url: string, options: TransferOptions = {}): TransferTask<MobileFile> {
  const fetcher = loadExpoFetch(), fs = loadExpoFiles()
  if (!fetcher || !fs || typeof AbortController === 'undefined') return unavailable()
  return runTransfer(url, options, (_timeout, progress) => downloadFlight(url, fetcher, fs, progress))
}
