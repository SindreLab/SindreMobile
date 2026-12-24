import { createElement } from 'react'
import { Text } from 'react-native'
import { nativeAudio } from './audio/host.ts'
import type { VideoPlayer as PortableVideoPlayer } from './video/index.tsx'

export type { Clip, RecordOptions } from './audio/session.ts'

/** 通用入口不安装可选原生媒体插件。需要播放器或录音时从 media/expo 显式绑定。 */
export const audio = {
  record: (...args:Parameters<ReturnType<typeof nativeAudio>['record']>)=>nativeAudio().record(...args),
  play: (...args:Parameters<ReturnType<typeof nativeAudio>['play']>)=>nativeAudio().play(...args),
  stopRecording:()=>nativeAudio().stopRecording(),cancelRecording:()=>nativeAudio().cancelRecording(),
  pauseRecording:()=>nativeAudio().pauseRecording(),resumeRecording:()=>nativeAudio().resumeRecording(),
  getVolumeLevel:()=>nativeAudio().getVolumeLevel(),stopPlayback:()=>nativeAudio().stopPlayback(),
}
export function VideoPlayer({ src }: Parameters<typeof PortableVideoPlayer>[0]) {
  return createElement(Text, null, !src ? '没有可播放的视频。' : '请先接入原生媒体适配器。')
}

export {video, waveform, readWaveform, setMediaEditor} from './editor/index.ts'

export { AudioRecorder } from './audio/recorder-panel.native.tsx'
export { setNativeAudioHost } from './audio/host.ts'
export type { RecorderProps } from './audio/recorder.ts'

export { VideoPlaybackHost } from './video/host.native.tsx'
export {setVideoPlaybackHost} from './video/playback.ts'
