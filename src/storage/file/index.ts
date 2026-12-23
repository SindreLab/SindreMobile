import Taro from '@tarojs/taro'
import { pickFile } from './picker'
export type { MobileFile } from './picker'

/** 例：点击按钮时 await file.pick()；取消是普通结果，不会触发上传。 */
export const file = { pick: () => pickFile(process.env.TARO_ENV, Taro) }
