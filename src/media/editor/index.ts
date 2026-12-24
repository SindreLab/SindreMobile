import {createVideoEditor,type Driver} from './common.ts'
import {wechatMedia, type WeChatMedia} from './weapp.ts'
import {playVideo,stopVideo} from '../video/playback.ts'

export {createVideoEditor, MediaError} from './common.ts'
export type {Driver, Edit, Crop, MediaFile, MediaSource, VideoFrame, Quality, Task} from './common.ts'
export {waveform,readWaveform} from './waveform.ts'

const bindings=new Set<{driver:Driver}>()
/** 应用初始化时可绑定 H5 编解码器或原生 SDK；微信默认采用官方宿主。 */
export function setMediaEditor(driver:Driver) {
  const binding={driver};bindings.add(binding)
  return () => {bindings.delete(binding)}
}
const editor=createVideoEditor(()=>{
  const current=[...bindings].at(-1);if(current)return current.driver
  const wx=(globalThis as {wx?:WeChatMedia}).wx
  return wx ? wechatMedia(wx) : {platform:'unconfigured'}
})

export const video={...editor,play:playVideo,stopPlayback:stopVideo}
