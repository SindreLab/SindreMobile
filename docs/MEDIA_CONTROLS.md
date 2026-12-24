# 统一录音与可见视频播放

一行使用共享录音界面，不在页面加载时请求麦克风。默认时长 60 秒，支持暂停、继续、停止、取消、试听；止录成功才得到新的临时 Clip。选择自己的保存位置后再持久化。

```tsx
import { AudioRecorder } from 'sindremobile'
export default function App() { return <AudioRecorder /> }
```

业务可传 `title`、`maxDurationMs`、`onSave(clip)`；保存回调可返回 Promise；成功接收 Clip 所有权，随后负责持久化、错误重试和释放，失败时面板保留录音可重试。未保存时保留当前试听录音，面板退出或替换时释放。停止或取消页面只作用于该面板发起的录音；不会取消其他组件的会话。普通录音按钮和后台业务（不包含系统后台录音）可继续使用无界面低层入口：

```ts
import { audio } from 'sindremobile/media'
const promise = audio.record({ onStart: onStarted, signal: controller.signal })
// 下面分别在用户点击对应按钮时调用，不要一次性执行：
await audio.pauseRecording()
await audio.resumeRecording()
const level = audio.getVolumeLevel()
audio.stopRecording()
const clip = await promise
```

| 平台 | 暂停 / 继续 | 实时相对电平 | 录音文件 |
|---|---|---|---|
| H5 | 浏览器 MediaRecorder 事件确认 | Web Audio 分析当前麦克风流，不连接扬声器 | 浏览器实际支持的容器编码 |
| 微信小程序 | RecorderManager 原生暂停/继续回调确认 | 未提供的宿主能力明示不支持，不从压缩 MP3 伪造音量 | 宿主临时文件 |
| Expo Android / iOS | Expo AudioRecorder.pause/record + getStatus 确认 | 官方 metering，归一化 0～1 | 本实例独立缓存文件 |
| 未配置宿主 | 不支持 | 不支持 | 无 |

实时波形展示最近的相对电平；不是原始采样序列、未经校准不是声压级。录后 PCM 波形与可选文件解码见 [MEDIA_EDITING.md](MEDIA_EDITING.md)。后台切换取消该录音，暂停中的会话仍占用录音设备；关闭、取消或权限拒绝后释放资源。微信宿主决定暂停期间限时行为；H5 与 Expo 按录制时间计入时限。

原生在宿主启动阶段绑定一次已有的 `createExpoAudio(sdk, host)` 返回值：

```ts
import { setNativeAudioHost } from 'sindremobile/media'
setNativeAudioHost(expoAudio)
```

初始化及适配细节见 [EXPO_MEDIA.md](EXPO_MEDIA.md)。未安装或绑定原生媒体插件不假装能录音。

## 播放

普通嵌入式预览继续使用 `<VideoPlayer src={url}/>`。点击操作希望打开统一可见播放窗口时：

```ts
import { video } from 'sindremobile/media'
const result = await video.play(url, { title: '文件预览', signal: controller.signal })
```

H5 默认使用浏览器可见对话框及原生控制条，浏览器禁止自动播放时允许用户直接点击播放。微信 App 根挂载 `<VideoPlaybackHost />`；Expo 原生 App 根挂载 `<VideoPlaybackHost player={ExpoVideoPlayer}/>`，其中 ExpoVideoPlayer 由原有 `createExpoVideoPlayer` 创建，复用官方 VideoView（含播放结束回调），不再增加新的播放器依赖。不同宿主可局部组合。自然播放结束返回成功；关闭、隐藏应用、明确取消或 `video.stopPlayback()` 返回 cancelled；失败和 unsupported 不伪造成完成。没有主动打开视频前不请求远程资源。

开发自检：`node --test tests/media.test.mjs tests/expo-media.test.mjs tests/video-playback.test.mjs`；H5 定向复测 `node qa/media-controls-browser.mjs`（qa 下已安装锁定 Playwright），只使用 Chromium 虚拟麦克风和仓库自带视频。真机麦克风/录音权限、微信 AppID、原生 Expo 实机中断、三端截图及设备编码与性能仍须统一验收。
