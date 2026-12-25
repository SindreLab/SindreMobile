import {createResumeDownload,createBlobDownloadStore,type ResumeDownload} from './resume.ts'
import Taro from '@tarojs/taro'
import {webDurable} from './durable-web.ts'
import {wxDurable} from './durable-weapp.ts'
import type {ResumableOptions} from './durable.ts'
export type {ResumableOptions} from './durable.ts'
import type { MobileFile } from '../../storage/file'
import { blobSource, tusUpload } from './tus'
import { webTransfer } from './browser'
import { wxDownload, wxUpload } from './weapp'
import { runTransfer, TransferError, type TransferOptions, type TransferTask, type UploadOptions } from './task'
export { TransferError } from './task'
export type { TransferOptions, TransferProgress, TransferTask, UploadOptions } from './task'

/** 上传一个显式选择的文件，返回服务端原始响应文本；POST 不自动重试。 */
export function upload(url: string, options: UploadOptions): TransferTask<string> {
  return runTransfer(url, options, (timeout, progress) => {
    if (!options.file?.name || (options.field !== undefined && !options.field.trim())) throw new TransferError('invalid_input')
    if (options.protocol === 'tus') {
      if (process.env.TARO_ENV !== 'h5' || typeof fetch !== 'function' || typeof AbortController === 'undefined')
        throw new TransferError('unsupported')
      return tusUpload(url,options,blobSource(options.file.blob),globalThis.fetch,progress)
    }
    if (options.protocol !== undefined && options.protocol !== 'multipart') throw new TransferError('invalid_input')
    if (process.env.TARO_ENV === 'h5') return webTransfer(url, timeout, progress, options)
    if (process.env.TARO_ENV === 'weapp') return wxUpload(Taro, url, options, timeout, progress)
    throw new TransferError('unsupported')
  })
}

/** 下载为临时文件引用，不覆盖用户文件。微信返回临时路径，浏览器返回 Blob。 */
function downloadOnce(url: string, options: TransferOptions = {}): TransferTask<MobileFile> {
  return runTransfer<MobileFile>(url, options, (timeout, progress) => {
    if (process.env.TARO_ENV === 'h5') return webTransfer(url, timeout, progress)
    if (process.env.TARO_ENV === 'weapp') return wxDownload(Taro, url, timeout, progress)
    throw new TransferError('unsupported')
  })
}

export const download=Object.assign(downloadOnce,{resumable:(url:string,config:ResumableOptions={})=>
 config.resumeKey!==undefined ? (process.env.TARO_ENV==='weapp' ? wxDurable(url,config,Taro) : process.env.TARO_ENV==='h5' ? webDurable(url,config) : createResumeDownload(url,{platform:'UNKNOWN'},config)) : createResumeDownload(url,{
 platform:process.env.TARO_ENV==='h5'?'H5':'WEAPP',fetcher:process.env.TARO_ENV==='h5'&&typeof fetch==='function'?fetch:undefined,
 createStore:process.env.TARO_ENV==='h5'&&typeof Blob!=='undefined'?async()=>createBlobDownloadStore():undefined},config),resume:(task:ResumeDownload,options?:TransferOptions)=>task.resume(options)})
export type {ResumeDownload,ResumeSnapshot,ResumeState} from './resume.ts'
