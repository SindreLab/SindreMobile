# 录音、试听与视频预览

后续编辑能力见 [波形、截图、裁剪及压缩](MEDIA_EDITING.md)；本页记录原始 P0 播放/录制范围。

使用 `sindremobile/media` 在录音按钮上获取一段临时音频，在用户再次点击时试听。页面打开不会启用麦克风或自动播放，也不会上传文件。可运行的页面见 [媒体试音](../examples/media/MediaCheck.tsx)。

```tsx
import { audio, VideoPlayer, type Clip } from 'sindremobile/media'

let clip: Clip | undefined

// 这些回调分别绑定到界面的按钮上，不要放到挂载钩子里。
async function onRecord() {
  const result = await audio.record({ maxDurationMs: 30_000 })
  if (!result.ok) return showMessage(result.message)
  clip?.release()
  clip = result.value
}
function onStop() { audio.stopRecording() }
async function onListen() {
  if (!clip) return
  const result = await audio.play(clip.uri)
  if (!result.ok && result.reason !== 'cancelled') showMessage(result.message)
}

// 嵌入有控制条的视频，由用户决定是否播放：
<VideoPlayer src="/fixtures/check.mp4" title="预览视频" />
```

`showMessage` 由界面提供。默认限时 60 秒；`maxDurationMs` 接受 1～600000 毫秒。可选 `onStart` 仅在宿主实际开始录音时触发。停止或达到时限才获得 `Clip`。拒绝授权、取消或空录音不会产生文件。录音与音频播放器各自最多占用一个会话。

| 操作 | 行为 |
| --- | --- |
| `audio.stopRecording()` | 已开始则保留这段音频；还在等待授权则取消，并释放迟到的媒体流。 |
| `audio.cancelRecording()` | 丢弃本次录音；应用进入后台也会取消。不影响已经成功取得的上一段。 |
| `audio.play(uri)` / `audio.stopPlayback()` | 自然播放到结尾才返回成功；主动停止返回 `cancelled`。 |
| `clip.release()` | 页面卸载或替换录音时调用，可重复调用。浏览器回收对象 URL；微信临时路径按平台规则回收，不等于永久文件。 |

**平台：** H5 使用浏览器原生 MediaRecorder、Audio 和视频控制条。录音需要 HTTPS 或 localhost、用户点击和浏览器授权；编码随浏览器，不能把所有文件强行按 MP3 处理。微信小程序接宿主 [RecorderManager](https://developers.weixin.qq.com/miniprogram/dev/api/media/recorder/wx.getRecorderManager.html) 和 [InnerAudioContext](https://developers.weixin.qq.com/miniprogram/dev/api/media/audio/wx.createInnerAudioContext.html)，业务小程序需按自身用途完成录音隐私声明及用户授权。Expo Android/iOS 走独立的按需入口，不使用 Taro 默认导入，见 [Expo 原生配置与验收](EXPO_MEDIA.md)。本切片不录制视频、不打开相机，也不包含编辑、截取或后台录音。

**验证：** `bun install --frozen-lockfile` 后执行 `bun run typecheck`、`node --test tests/media.test.mjs`、`node qa/media-build.mjs h5 weapp`。最后一个命令输出两个实际产物路径。H5 进一步用 `qa/` 的冻结依赖及真实 Chromium 执行 `node qa/media-browser.mjs <H5输出路径> <截屏目录>`。测试只使用浏览器虚拟麦克风，以及仓库内从波形与 440 Hz 音调合成的 [1.5 秒视频](../examples/media/check.mp4)；不读取私人的录音或摄像头。视觉检查会确认标题四个中文字实际渲染为不同字形，而不是缺字方框。相关 CI 可下载浅色和深色的原始截图；只有浏览器任务通过才有对应实测结论。微信生产包编译和微信适配器合成测试，不替代微信开发者工具/手机授权、录放及系统打断实测。

需要暂停、继续、当前电平、可视录音面板和 `video.play()` 的应用，见[统一录音与播放](MEDIA_CONTROLS.md)。
