# 本地 AI：视觉、实时跟踪、文本及音频

**能力与验收分开记录。** 默认 App 不安装 Google Tasks、不带模型。要使用某个任务，仅加入对应 SDK 和模型；业务输入不上传，也没有隐式云回退。本页演示的 API 已在此分支实现，不能因此推断所有平台已验收。单图分类另见 [H5](AI_CLASSIFIER.md) 与 [原生构建](AI_NATIVE.md)。

| 业务 | H5 | 已选配的 Android/iOS | 微信小程序 |
| --- | --- | --- | --- |
| 手、手势、脸、脸部标志点、姿态、物体 | 官方 Tasks 图片/VIDEO；可取景 | 官方 SDK 图片/VIDEO；默认读应用提供的 JPEG/PNG 或受控帧源；真机待验 | 无官方处理桥，返回 unsupported |
| 分割掩膜、图像向量 | 官方 Tasks | 可选官方视觉桥，真机待验 | 同上 |
| 手、脸、姿态、物体界面 | 取景/切换/覆盖物/停止；默认不打开相机 | 自定义宿主预览不等于通过真机验收 | 没有原生模型，不伪造结果 |
| 文本分类/向量、音频分类 | 官方 Text/Audio SDK + 本地模型 | 本批未交付这三项的原生桥 | 未实现 |
| 语音识别/合成 | 官方 1.5.0 接口，需提供兼容 ASR/TTS 模型；本批未验证模型效果 | 本批未交付 | 未实现 |

## H5：最短调用

```ts
import { createWebVision } from 'sindremobile/ai/vision-web'

const { vision, models } = createWebVision(() => import('@mediapipe/tasks-vision'), {
  wasmRoot: '/mediapipe/wasm', modelRoot: '/models', maxHands: 2,
})
await models.preload('hand')                   // 可选；首次调用也会预热
const result = await vision.detectHand(canvas) // {ok: true, value: {landmarks, worldLandmarks, handedness}}
if (!result.ok) console.warn(result.message)
// 在用户操作中 await vision.detectHand() 可打开可取消的单帧取景器。
// 已授权、已播放的视频也能复用：不会关闭调用方的视频流。
const tracking = await vision.trackHand(console.log, {video, maxFps: 12})
if (tracking.ok) { tracking.value.stop(); await tracking.value.finished }
await models.clearCache() // 释放内存任务；不会删除显式下载的离线模型
```

同源 HTTPS（本地可用 localhost）：将选用的官方 SDK 的 wasm 文件与模型放在上面的目录，并在该页面的 head 设置 `connect-src 'self'`。不能把第三方 CDN 或诊断当作离线模式。模型加载按字节数和 SHA-256 校验。默认 CPU；可配置 GPU，实际设备可用性需验。实时会话使用独立 VIDEO 图，限制帧率，繁忙时跳帧；页面离开/取消时收尾，迟到的授权不会留下相机。

React：从 `sindremobile/ai/trackers` 导入 `HandTracker`、`FaceTracker`、`PoseTracker` 或 `ObjectDetector`，传 `runtime`，或使用 `<VisionTrackerProvider.Provider value={runtime}>`。点击开始后才预热并申请摄像头。组件的输入与结果有明确状态，不以 Canvas 假图代替推理。

## Android / iOS 

构建命令见 [AI_NATIVE.md](AI_NATIVE.md)。将需要的官方视觉模型（保持文件名和版本）放到 `SINDRE_MEDIAPIPE_MODELS` 指定的本机目录；构建只收录通过清单校验的视觉模型。分类独立使用 `SINDRE_MEDIAPIPE_MODEL`。均未设置时不链接原生 ML SDK。原生工作在本地 CPU；Android 最低 API 28，iOS 对应定制宿主，不是 Expo Go。

```ts
import {createNativeVision} from 'sindremobile/ai/mediapipe-native'
const ai = createNativeVision({allowsUsageMetrics: () => settings.userAllowedGoogleSdkMetrics})
const hand = await ai.vision.detectHand(jpegBytes)
if (hand.ok) draw(hand.value.landmarks)
const tracking = await ai.vision.trackHand(drawResult, {frames: appCameraFrames, maxFps: 12})
if (tracking.ok) { tracking.value.stop(); await tracking.value.finished }
```

`frames.start(receive, fail, signal)` 只负责应用已经获授权的帧：向 `receive(bytes, timeMs)` 提供 PNG/JPEG 与同一会话递增的毫秒时间戳，返回停止函数。应用也能注入 `capture(signal)` 作为单帧取景入口；若未接入，直接告知不可用，而不是申请其他权限、读取用户媒体或回退云端。图像有大小限制，使用方向元数据并降采样；缺少/撤销宿主实际的 SDK 诊断授权不会开始新推理。对全帧 CameraX/AVCapture 原生零拷贝及真机功耗，不作声明。

## 音频、文本、模型下载

```ts
import {createWebLanguageAudio} from 'sindremobile/ai/language-audio-web'
const ai = createWebLanguageAudio({
  audioSDK: () => import('@mediapipe/tasks-audio'),
  textSDK: () => import('@mediapipe/tasks-text'),
})
await ai.audio.classify({samples: pcm, sampleRate: 16_000}) // 单声道 Float32Array
await ai.nlp.classify('Hello')
await ai.nlp.embed('Hello')
```

根据使用范围独立配置三个官方 SDK 的同源 WASM 路径。语音识别/合成须在 `speechModels.asr/tts` 显式注册对应的模型资产与许可；没有适配模型时返回 unavailable，不调用系统在线服务。通用模型的版本、大小、官方来源及摘要见 [catalog.ts](../src/ai/models/catalog.ts)。

H5 可显式 `models.download('hand', {signal, onProgress})`，校验后才持久化，重复下载直接复用；`models.removeDownload('hand')` 只移除这一模型，`models.clearDownloads()` 只清本库命名空间。也可以从 `sindremobile/ai/models-web` 导入 `createWebModelStore` 后注册自己的 `ModelAsset`。不把业务输入或推理结果放进 Cache Storage。WebAssembly、模型等应随应用提供；单独缓存模型不意味着整站已支持离线启动。

## 开发与验收

```sh
(cd qa/ai && bun install --frozen-lockfile)
node qa/ai/install-task-fixtures.mjs "$SINDRE_AI_FIXTURE_DIR"
node qa/ai/vision-tasks.mjs
node --test tests/ai-*.test.mjs
```

`PLAYWRIGHT_CHROMIUM_EXECUTABLE` 可指定已安装浏览器。该检查只允许本机回环地址，使用 Google 公开的双手图、由该图生成的视频流及合成音频，不会开启物理摄像头。Edge 159 的一次集中开发自检：真检出 2 只手、每手 21 点，VIDEO 连续 2 帧；分割与向量均得到输出，音频分类返回 3 个片段，文本输出 2 类并生成 512 维向量。脸/姿态在手图上只检查 SDK 调用和结构，不作为人脸/姿态准确率证据。模型下载第二次命中离线缓存。ASR/TTS 效果、Android/iOS 最新构建与物理手机性能、权限、隐私及耗电仍应按目标平台补验。
