import {createVideoEditor,type Driver} from './common.ts'
import {wechatMedia, type WeChatMedia} from './weapp.ts'

export {createVideoEditor, MediaError} from './common.ts'
export type {Driver, Edit, Crop, MediaFile, MediaSource, VideoFrame, Quality, Task} from './common.ts'
export {waveform,readWaveform} from './waveform.ts'

let override: Driver | undefined
/** 应用初始化时可绑定 H5 编解码器或原生 SDK；微信默认采用官方宿主。 */
export function setMediaEditor(driver:Driver) {
  override=driver
  return () => {if(override===driver) override=undefined}
}
export const video=createVideoEditor(()=>{
  if(override)return override
  const wx=(globalThis as {wx?:WeChatMedia}).wx
  return wx ? wechatMedia(wx) : {platform:'unconfigured'}
})
