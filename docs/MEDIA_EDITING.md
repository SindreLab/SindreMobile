# 在本地编辑媒体

用毫秒截取时间、按显示方向的原始像素裁剪画面，或仅压缩文件。源文件始终保留，结果是新的临时文件。模块不上传素材，不在不支持的平台返回原片冒充成果。

```ts
import { video } from 'sindremobile/media'

// app 启动时按下表绑定驱动一次。业务调用不区分平台：
const result = await video.edit(selectedFile, {
  range: { startMs: 500, endMs: 1500 },
  crop: { x: 16, y: 8, width: 64, height: 48 },
  quality: 'medium',
}, { signal: controller.signal, onProgress: updateProgress })
if (result.ok) {
  try { await showOrSave(result.value.uri) } finally { await result.value.release() }
} else if (result.reason !== 'cancelled') {
  showMessage(result.message)
}
```

| 能力 | H5（本地浏览器） | 微信小程序 | Android / iOS 自定义构建 |
|---|---|---|---|
| `video.trim(源, 起始毫秒, 结束毫秒)` | WebCodecs，可任意位置；精度受帧率影响 | 不提供精确参数，返回 `unsupported` | 原生精确截取 |
| `video.crop(源, {x,y,width,height})` | 以方向校正后的图像左上角为原点 | 不提供程序化区域裁剪 | 原生像素裁剪 |
| `video.compress(源, 'low' / 'medium' / 'high')` | 浏览器编码器；能力随文件/浏览器而变 | 官方 `compressVideo` | 原生质量预设 |
| `video.frame(源, 毫秒)` | PNG Blob、尺寸、帧时间 | 原生解码器返回 RGBA 和尺寸 | 原生 JPEG 临时路径、尺寸、实际帧时间 |
| `video.openEditor(源)` | 不支持 | 显式打开微信系统编辑器，用户自行编辑 | 不支持 |
| `waveform(声道列表, 柱数)` | 支持 | 支持 | 支持 |
| `readWaveform(文件字节)` | Web Audio 解码 | 可传入兼容的 Web Audio 解码器 | 传入兼容解码器或 PCM |

**绑定一次**：

- **H5**：按需安装 `mediabunny@~1.66.8`；在 H5 平台入口 `import { browserMedia } from 'sindremobile/media/editor/web'`，然后 `setMediaEditor(browserMedia)`。纯 H5 应用可直接 `import { video } from 'sindremobile/media/editor/web'`。传入用户选择的 `File` 或 `Blob`，不接受 HTTP/清单；支持容器 MP4/MOV/WebM/MKV，浏览器仍需支持内部编解码器。输入≤128 MiB、编辑片段≤20 分钟、输出≤256 MiB、单帧≤16MP。默认保留音视频轨，需要静音时明确传入 `{mute:true}`。容器/编码器可能重编码，不保证比特级复制，也不保证每个输入压缩后都更小。
- **微信小程序**：在有 `wx` 的运行时，无需安装或配置；传入系统选择器给出的本机文件路径。未绑定 `compressVideo`/`createVideoDecoder` 的基础库会明确返回不支持。取消会结束业务等待，微信自身的压缩任务可能继续处理本地临时文件。微信自行回收临时文件；不会主动删除调用方文件。
- **Android / iOS 自定义构建**：选用 `react-native-nitro-media-kit@0.7.0` 和它要求的 Nitro Modules 版本，完成原生重新编译后，在原生应用初始化入口执行下方代码。**不支持 Expo Go**。只调用官方适配器，不向 H5/微信包静态导入原生二进制；平台返回的本地 URI 可用。原生宿主不应跨平台导入该包。

```ts
import { setMediaEditor } from 'sindremobile/media'
import { nativeMedia } from 'sindremobile/media/editor/native'
import * as nitro from 'react-native-nitro-media-kit'
const unbind = setMediaEditor(nativeMedia(nitro))
```

波形默认 128 柱；从各声道共同计算 min、max、RMS，不先平均声道，反相立体声也有幅值。柱数 1–4096，最多为 PCM 样本数。普通长录音可先按业务分段，文件解码入口上限 64 MiB。主动传入的解码器由业务方关闭；自动创建的浏览器解码器用完即关闭。

```ts
import { waveform, readWaveform } from 'sindremobile/media'
const pcmBars = waveform([leftPcm, rightPcm], 120)
const fileBars = await readWaveform(await localAudioFile.arrayBuffer(), { bins: 120 })
```

**证据边界**：`tests/media-editing.test.mjs` 验证参数、取消、源文件保护、临时资源回收、波形和宿主契约；`qa/media-editing-browser.mjs` 用真实 Chromium 的本地编码器和 FFprobe 对照文件尺寸、时间、轨道、裁剪输出。单元替身不是微信或 Android/iOS 真机；三端实机、设备编解码矩阵、长片内存峰值、精确 A/V 同步均留待统一验收。本页不代表直播或通话业务已经交付。实时预览、本地取帧和录制见[实时相机](MEDIA_LIVE.md)。

参考：[Mediabunny 的转换方式](https://mediabunny.dev/guide/converting-media-files)、[微信视频压缩](https://developers.weixin.qq.com/miniprogram/dev/api/media/video/wx.compressVideo.html)、[微信用户编辑器](https://developers.weixin.qq.com/miniprogram/dev/api/media/video/wx.openVideoEditor.html)、[微信视频解码器](https://developers.weixin.qq.com/miniprogram/dev/api/media/video-decoder/wx.createVideoDecoder.html)、[原生 Media Kit](https://github.com/SameerAther/react-native-nitro-media-kit)。

[定向自检记录（JSON）](evidence/media/editing-local.json)。
