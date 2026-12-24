import { createAudio, unsupportedAudio, type AudioController } from './session.ts'
const fallback=createAudio(unsupportedAudio('NATIVE'))
const hosts=new Set<{controller:AudioController}>()
/** 可选 Expo 宿主绑定一次；无绑定不自动打开设备。 */
export function setNativeAudioHost(controller:AudioController) {
  const entry={controller};hosts.add(entry)
  return()=>{if(hosts.delete(entry)&&![...hosts].some(x=>x.controller===controller)){controller.cancelRecording();controller.stopPlayback()}}
}
export function nativeAudio(){return [...hosts].at(-1)?.controller??fallback}
