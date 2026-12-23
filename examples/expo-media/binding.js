// @ts-check
import * as ExpoAudio from 'expo-audio'
import { Paths, File } from 'expo-file-system'
import { useVideoPlayer, VideoView } from 'expo-video'
import { AppState, Platform, Text } from 'react-native'
import { createExpoAudio, createExpoVideoPlayer } from 'sindremobile/media/expo'

// 绑定不请求麦克风。只有录音按钮会调用 audio.record()。
export const audio = createExpoAudio(ExpoAudio, {
  appState: AppState, platform: Platform.OS,
  cacheUri: () => Paths.cache.uri, file: uri => new File(uri),
})
export const VideoPlayer = createExpoVideoPlayer({
  useVideoPlayer, VideoView: props => <VideoView {...props} />, appState: AppState,
  renderMessage: text => <Text accessibilityRole="alert">{text}</Text>,
})
