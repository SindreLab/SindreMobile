import { Group, Screen, AudioRecorder, VideoPlayer } from 'sindremobile'

/** 直接使用默认录音界面；挂载不请求权限，只有点击才使用麦克风。 */
export default function MediaCheck() {
  return <Screen title="媒体试音" caption="音频与视频">
    <AudioRecorder title="录音" maxDurationMs={30_000} />
    <Group title="视频"><VideoPlayer src="/fixtures/check.mp4" title="合成测试片" /></Group>
  </Screen>
}
