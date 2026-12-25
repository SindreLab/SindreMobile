import {nativeResume} from './resume.native.ts'
import type {ResumeDownload} from './resume.ts'
import { grantedFile, loadExpoFiles } from '../../storage/file/expo-files.ts'
import type { MobileFile } from '../../storage/file/picker.ts'
import { loadExpoFetch } from '../http/expo-fetch.ts'
import { tusUpload } from './tus.ts'
import { uploadFlight } from './upload.native.ts'
import { downloadFlight } from './download.native.ts'
import { runTransfer, TransferError, type TransferOptions, type TransferTask, type UploadOptions } from './task.ts'
export { TransferError } from './task.ts'
export type { TransferOptions, TransferProgress, TransferTask, UploadOptions } from './task.ts'

function unavailable<T>(): TransferTask<T> {
  return Object.assign(Promise.reject<T>(new TransferError('unsupported')), { cancel() {} })
}
/** 例：await http.upload(url, { file: picked.value, idempotencyKey: operationId })。 */
export function upload(url: string, options: UploadOptions): TransferTask<string> {
  const fetcher = loadExpoFetch()
  if (!fetcher || !options || typeof AbortController === 'undefined') return unavailable()
  if (options.protocol === 'tus') return runTransfer(url, options, (_timeout, progress) => {
    const grant = grantedFile(options.file)
    if (!grant || typeof grant.file.open !== 'function') throw new TransferError('invalid_input')
    return tusUpload(url, options, {size:grant.size,open:()=>grant.file.open('r')}, fetcher, progress)
  })
  if (options.protocol !== undefined && options.protocol !== 'multipart')
    return runTransfer(url,options,()=>{throw new TransferError('invalid_input')})
  if (options.idempotencyKey === undefined || typeof FormData === 'undefined') return unavailable()
  return runTransfer(url, options, () => uploadFlight(url, options, fetcher))
}
/** 例：const task = http.download(url); await task 得到临时 path，也可 task.cancel()。 */
function downloadOnce(url: string, options: TransferOptions = {}): TransferTask<MobileFile> {
  const fetcher = loadExpoFetch(), fs = loadExpoFiles()
  if (!fetcher || !fs || typeof AbortController === 'undefined') return unavailable()
  return runTransfer(url, options, (_timeout, progress) => downloadFlight(url, fetcher, fs, progress))
}

export const download=Object.assign(downloadOnce,{resumable:nativeResume,resume:(task:ResumeDownload,options?:TransferOptions)=>task.resume(options)})
export type {ResumableOptions} from './durable.ts'
export type {ResumeDownload,ResumeSnapshot,ResumeState} from './resume.ts'
