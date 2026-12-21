import Taro from '@tarojs/taro'
import { browserAudio } from './h5.ts'
import { createAudio, fail, type AudioDriver } from './session.ts'
import { wechatAudio } from './weapp.ts'

export { VideoPlayer } from './video'
export type { Clip, RecordOptions } from './session.ts'

function notAvailable<T>(name: string) {
  return { result: Promise.resolve(fail<T>(name, 'UNKNOWN', 'unsupported')), stop() {}, cancel() {} }
}
const fallback: AudioDriver = {
  platform: 'UNKNOWN', record: () => notAvailable('audio.record'), play: () => notAvailable('audio.play'),
}
/** 模块可导入不代表平台已验收；未接入的原生宿主返回 unsupported。 */
export const audio = createAudio(process.env.TARO_ENV === 'h5' ? browserAudio :
  process.env.TARO_ENV === 'weapp' ? wechatAudio(Taro) : fallback)
