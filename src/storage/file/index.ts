import {fileActions} from './actions'
export {setZIPCodec} from './operations.ts'
export type {ArchiveEntry,ZIPCodec} from './operations.ts'
import Taro from '@tarojs/taro'
import { pickFile } from './picker'
export type { MobileFile } from './picker'

/** 例：点击按钮时 await file.pick()；取消是普通结果，不会触发上传。 */
export const file = { ...fileActions, pick: () => pickFile(process.env.TARO_ENV, Taro) }

export {pdf,setPDFViewer} from './pdf'
