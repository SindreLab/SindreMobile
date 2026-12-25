# 本地实时相机与录像

此处的“实时”指**当前用户可见的本地相机预览与实时帧**；不连接服务器，不实现 RTMP、RTC 通话或远程监控。普通微信/原生应用如果只要系统拍一段视频，可直接使用已有的 `camera.recordVideo({maxSeconds:10})`。编辑既有视频用[媒体编辑](MEDIA_EDITING.md)。

## H5：明确点击后开启

预先放置可见、未被其他流占用的 `<video playsinline muted>` 和“停止”按钮；页面卸载时停止。只需预览时不传 `onFrame`，不会把像素读回 JS。麦克风默认**关闭**；需要音频时明确传 `audio:true`，由浏览器请求权限。

```ts
import { openWebCamera } from 'sindremobile/media/live'
const camera = await openWebCamera(previewVideo, {
  signal: screenController.signal,
  maxFps: 8,
  onFrame: ({width,height,rgba}) => updateLocalAnalysis(width,height,rgba),
})
if (camera.ok) {
  // 在对应的按钮中调用，不是开始预览就录！
  recordButton.onclick = async () => {
    const clip = await camera.value.record(10)
    if (clip.ok) {
      try { await showOrSave(clip.value.uri) } finally { await clip.value.release() }
    }
  }
  finishRecording.onclick = () => camera.value.stopRecording()
  stopCamera.onclick = () => camera.value.stop()
}
```

H5 需要安全上下文、`getUserMedia` 和用户授权。录制额外需要 `MediaRecorder`；支持预览不等于支持编码。默认 10 秒、可选 1–60 秒、生成文件不超过 128 MiB。离页/隐藏、轨道结束或主动 `stop()` 会释放全部轨道并清除预览绑定；尚未交付的录制返回 `cancelled` 而不是半段文件。输出保留浏览器实际 MIME 类型，不假设 MP4。

## 移动宿主

- **微信**：将可见 `<Camera frameSize="medium">` 挂载并取得用户授权；准备后调用 `openWeChatCamera(wx.createCameraContext(), unmountCamera, options)`。微信提供 `onCameraFrame`、`startRecord`、`stopRecord`；系统可能提前结束视频，返回的是实际完成的本地文件。帧分析、预览和录像分别检测。保留可见预览的宿主即使没有 `onCameraFrame`，也能预览并在有录像接口时录制；只有显式请求帧且宿主缺少帧接口时才返回不支持（预检查失败不会接管调用方的视图）。离页时调用 `stop()` 或中止页面信号。系统权限/UI由相机组件负责。微信管理生成的临时文件。
- **Expo Android / iOS**：使用已经授权、可见、`mode="video"` 的 `CameraView`；只要视频时明确设置 `mute={true}`。在 `onCameraReady` 后调用 `openExpoCamera(ref.current, unmountCamera, {signal, releaseFile})`。可传入 `releaseFile:uri => new File(uri).delete()`（Expo FileSystem）以显式删除仅本次生成的缓存文件。离页调用 `stop()`，让页面卸载相机以释放设备。Expo CameraView 提供预览与录制，**不提供通用 JS RGBA 流**，在设置 `onFrame` 时明确返回 `unsupported`；不会循环截图伪装实时流。
- `unmountCamera` 是业务视图的卸载回调，不是把组件设为透明。页面需要在用户撤回权限、进入后台、导航离开时中止信号或调用停止；不会自动重新授权。某些原生设备录制声音需要单独的麦克风权限；不要为预览提前打开它。

实时帧采用时间限频（默认 8 FPS，范围 1–30）和背压，上一条异步消费未完成就跳过新帧，不堆积图像。H5 JS 预览采样最长边 640 像素；微信取组件选择的帧尺寸。帧回调不应保存敏感素材到日志或自动上传。实际热功耗、帧率、设备/微信 AppID 权限体验需在统一真机验收中确认。

参考：[MDN getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)、[微信相机帧](https://developers.weixin.qq.com/miniprogram/dev/api/media/camera/CameraContext.onCameraFrame.html)、[Expo Camera](https://docs.expo.dev/versions/v58.0.0/sdk/camera/)。

[无声虚拟摄像头、编解码与契约记录](evidence/media/editing-local.json)。
