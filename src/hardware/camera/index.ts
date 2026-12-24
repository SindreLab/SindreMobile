import Taro from '@tarojs/taro'
import { taroCamera } from './taro'

export const { camera, image } = taroCamera(process.env.TARO_ENV, Taro)
export type { RecordVideoOptions, ContinuousScanOptions } from './access'
