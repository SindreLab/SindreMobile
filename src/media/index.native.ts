import { createElement } from 'react'
import { Text } from 'react-native'
import { createAudio, unsupportedAudio } from './audio/session.ts'
import type { VideoPlayer as PortableVideoPlayer } from './video/index.tsx'

export type { Clip, RecordOptions } from './audio/session.ts'

/** 通用入口不安装可选原生媒体插件。需要播放器或录音时从 media/expo 显式绑定。 */
export const audio = createAudio(unsupportedAudio('NATIVE'))
export function VideoPlayer({ src }: Parameters<typeof PortableVideoPlayer>[0]) {
  return createElement(Text, null, !src ? '没有可播放的视频。' : '请先接入原生媒体适配器。')
}

export {video, waveform, readWaveform, setMediaEditor} from './editor/index.ts'
