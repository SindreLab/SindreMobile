import type { MobileFile } from '../../storage/file/picker.ts'
import { TransferError, type TransferOptions, type TransferTask, type UploadOptions } from './task.ts'
export { TransferError } from './task.ts'
export type { TransferOptions, TransferProgress, TransferTask, UploadOptions } from './task.ts'

function unavailable<T>(): TransferTask<T> {
  return Object.assign(Promise.reject<T>(new TransferError('unsupported')), { cancel() {} })
}
/** 原生文件插件尚未接入。不隐式访问路径、申请权限、发请求或返回虚假进度。 */
export function upload(_url: string, _options: UploadOptions): TransferTask<string> { return unavailable() }
export function download(_url: string, _options: TransferOptions = {}): TransferTask<MobileFile> { return unavailable() }
