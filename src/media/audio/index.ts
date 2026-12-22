import Taro from '@tarojs/taro'
import { browserAudio } from './h5.ts'
import { createAudio, unsupportedAudio } from './session.ts'
import { wechatAudio } from './weapp.ts'

export type { Clip, RecordOptions } from './session.ts'

/** 模块可导入不代表平台已验收；未接入的原生宿主返回 unsupported。 */
export const audio = createAudio(process.env.TARO_ENV === 'h5' ? browserAudio :
  process.env.TARO_ENV === 'weapp' ? wechatAudio(Taro) : unsupportedAudio('UNKNOWN'))
