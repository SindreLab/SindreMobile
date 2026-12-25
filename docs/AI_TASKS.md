# 本地 AI：视觉、实时跟踪、文本及音频

**能力与验收分开记录。** OCR、扫描、抠图、RNNoise 与用户授权的服务化 AI 见 [可选任务](AI_OPTIONAL_TASKS.md)。 默认 App 不安装 Google Tasks、不带模型。要使用某个任务，仅加入对应 SDK 和模型；业务输入不上传，也没有隐式云回退。本页演示的 API 已在此分支实现，不能因此推断所有平台已验收。单图分类另见 [H5](AI_CLASSIFIER.md) 与 [原生构建](AI_NATIVE.md)。

| 业务 | H5 | 已选配的 Android/iOS | 微信小程序 |
| --- | --- | --- | --- |
| 手、手势、脸、脸部标志点、姿态、物体 | 官方 Tasks 图片/VIDEO；可取景 | 官方 SDK 图片/VIDEO；默认读应用提供的 JPEG/PNG 或受控帧源；真机待验 | 无官方处理桥，返回 unsupported |
| 分割掩膜、图像向量 | 官方 Tasks | 可选官方视觉桥，真机待验 | 同上 |
| 手、脸、姿态、物体界面 | 取景/切换/覆盖物/停止；默认不打开相机 | 自定义宿主预览不等于通过真机验收 | 没有原生模型，不伪造结果 |
| 文本分类/向量、音频分类 | 官方 Text/Audio SDK + 本地模型 | 可选官方 Tasks；本地文本和单声道 PCM，尚待集中模拟器/真机验收 | 未实现 |
| 语音识别/合成 | 官方 1.5.0 接口，需提供兼容 ASR/TTS 模型；本批未验证模型效果 | iOS：系统离线识别／已安装语音；Android：官方 Tasks 与自备许可模型；真机及效果待验 | 无默认本地服务，返回 unsupported |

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

`frames.start(receive, fail, signal)` 只负责应用已经获授权的帧：向 `receive(bytes, timeMs)` 提供 PNG/JPEG 与同一会话递增的毫秒时间戳，返回停止函数。不想自己写帧源时，在**明确选择摄像头的** Expo 宿主安装与当前 Expo SDK 匹配的 `expo-camera`、`expo-file-system`。在 Expo 的 `expo-camera` 插件里提供 iOS 的拍照用途说明；**只做视觉**的宿主可设 `microphonePermission: false`、`recordAudioAndroid: false`，不要为识别图像额外索要录音权限。引入 `createExpoTrackerHost` 并使用下面的配置：

```tsx
import {createExpoTrackerHost} from 'sindremobile/ai/tracker-camera'
import {HandTracker} from 'sindremobile/ai/trackers'
// 在原生应用的组件中或界面外创建一次；这个调用本身不会申请权限。
const host = createExpoTrackerHost({allowsUsageMetrics: () => settings.userAllowedGoogleSdkMetrics})
// Android/iOS：把 host 传给跟踪组件。H5/微信入口返回 null，不加载 Expo。
return host ? <HandTracker host={host} /> : null
```

模型预热成功后才申请摄像头并显示预览。默认每帧处理结束后至少等待 333 ms，使用单张 JPEG，不承诺实时视频帧率；本应用缓存中的临时快照在读取/取消后清除，不写入相册。检测框按 SDK 实际解码尺寸及宿主的裁切/镜像映射，未提供分数时不显示虚构的置信度。要启用 `host.runtime.vision.detectHand()` 的单次系统拍照，请复用硬件层的 `<CameraHost />`；宿主可以继续注入自己的原生帧/渲染管线。

应用也能注入 `capture(signal)` 作为单帧取景入口；若未接入，直接告知不可用，而不是申请其他权限、读取用户媒体或回退云端。图像有大小限制，使用方向元数据并降采样；缺少/撤销宿主实际的 SDK 诊断授权不会开始新推理。对全帧 CameraX/AVCapture 原生零拷贝及真机功耗，不作声明。

## 原生文本与音频的最短调用

把选择的官方模型放入 `SINDRE_MEDIAPIPE_LANGUAGE_MODELS`，例如只放 `yamnet.tflite` 即只打包声音分类权重。CLI 校验大小、摘要后再加入临时宿主；只读取应用显式传入的文本 / 单声道 PCM，不打开麦克风。

```ts
import {createNativeLanguageAudio} from 'sindremobile/ai/language-audio-native'
const ai = createNativeLanguageAudio({allowsUsageMetrics: () => settings.mediaPipeAccepted})
await ai.nlp.classify('一段已经取得的文本')
await ai.nlp.embed('example')
await ai.audio.classify({samples: monoPcm, sampleRate: 16_000})
await ai.models.clearCache()
```

未选装、未授权和执行错误分别返回，不上传输入。安装多个 Apple Tasks 时保持同一版本的 MediaPipeTasksCommon。测试中使用的英文模型不代表已验证中文准确率。

## 原生离线语音

单独选装：`SINDRE_NATIVE_SPEECH=1 bun run build ios`。iOS 不引入 Google 语音依赖，不打开麦克风，只有用户主动授权后才可用 Apple 的设备端语音识别；所选语言不支持离线识别就返回不可用，不回退网络。合成只使用系统已安装的 Apple 声音，返回 PCM，不自动播放。可用 `SINDRE_SPEECH_USAGE_DESCRIPTION` 自定义系统授权说明。

```ts
import {createNativeSpeech} from 'sindremobile/ai/speech-native'
const speech=createNativeSpeech({language:'zh-CN',allowsUsageMetrics:()=>settings.mediaPipeAccepted})
const state=await speech.getAccess('recognize')       // 只查询，不弹窗
// 仅在用户点击授权后调用：await speech.requestAccess()
const transcript=await speech.recognize({samples:monoPcm,sampleRate:16000},{signal})
const voice=await speech.synthesize('你好',{signal})
await speech.release()
```

Android 直接使用官方 AudioTranscriber/TextToSpeech。构建时指定 `SINDRE_SPEECH_MODELS=/本地授权模型目录`，其中的 `speech.json` 按需配置 `recognize`、`synthesize`；各项字段为 `file`（同目录模型文件名）、`size`（真实字节数）、`sha256`（64 位十六进制摘要）及非空 `license`。SDK 要求兼容的本地模型文件，不接受任意音频 TFLite；仓库不捆绑这两种权重。打包及首次解包都校验模型，模型留在应用私有目录，输入 PCM/文本不写盘。未配置模型不做假识别。取消会丢弃 Android 已开始的同步原生推理结果，不能保证立即释放 CPU。录音和按键授权由业务决定。

开发接口和包装用例不能作为 iOS/Android 语音准确率的证明：未使用真实语音、授权实体设备、各语言包或商业权重做统一验收。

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

H5 可显式 `models.download('hand', {signal, onProgress})`，校验后才持久化，重复下载直接复用；`models.removeDownload('hand')` 只移除这一模型，`models.clearDownloads()` 只清本库命名空间。也可以从 `sindremobile/ai/models-web` 导入 `createWebModelStore` 后注册自己的 `ModelAsset`。原生端可从 `sindremobile/ai/models-native` 调用 `createNativeModelStore()`：先 `store.register(asset)`，再由用户操作触发 `store.download(asset.id, {signal,onProgress})`。把注册返回的资产传给 `createNativeVision({models:{hand:assetWithCache},...})` 即可复用。它与网页共用版本、大小、SHA-256、取消和进度契约，只在自己独立的应用缓存中先暂存再发布；`remove(id)` 只清该项，`clearCache()` 只清本工具。在没有 Tasks 摘要接口的自定义宿主可传 `{sha256}`。这不是后台任意下载服务：源地址、许可和加载函数来自显式登记的模型，不接受 URL 输入代替权重。系统清理缓存后需重新下载。不把业务输入或推理结果放进缓存。WebAssembly、模型等应随应用提供；单独缓存模型不意味着整站已支持离线启动。

## 开发与验收

```sh
(cd qa/ai && bun install --frozen-lockfile)
node qa/ai/install-task-fixtures.mjs "$SINDRE_AI_FIXTURE_DIR"
node qa/ai/vision-tasks.mjs
node --test tests/ai-*.test.mjs
```

`PLAYWRIGHT_CHROMIUM_EXECUTABLE` 可指定已安装浏览器。该检查只允许本机回环地址，使用 Google 公开的双手图、由该图生成的视频流及合成音频，不会开启物理摄像头。Edge 159 的一次集中开发自检：真检出 2 只手、每手 21 点，VIDEO 连续 2 帧；分割与向量均得到输出，音频分类返回 3 个片段，文本输出 2 类并生成 512 维向量。脸/姿态在手图上只检查 SDK 调用和结构，不作为人脸/姿态准确率证据。模型下载第二次命中离线缓存。ASR/TTS 效果、Android/iOS 最新构建与物理手机性能、权限、隐私及耗电仍应按目标平台补验。


### 微信：只保存模型，不假装有本地推理后端

```ts
import { ai } from 'sindremobile'
import { createWeChatModelStore } from 'sindremobile/ai/models-wechat'
// sha256 是业务已采用的标准 SHA-256 摘要器：(bytes: Uint8Array) => Promise<64位十六进制字符串>。
// 宿主已经提供 Web Crypto SHA-256 时，可以不传。没有摘要能力不降级到 MD5 或 SHA-1。
const assets = createWeChatModelStore({sha256})
ai.configure({platform:'weapp', assets})
ai.models.register(authorizedModel)             // 只登记应用有权使用的模型权重
const downloaded = await ai.models.download(authorizedModel.id)
if (!downloaded.ok) console.warn(downloaded.message) // 如配额不足
await ai.models.clearCache({persistent:true}) // 只删 SDK 的模型目录
```

使用[官方文件管理器](https://docs.taro.zone/docs/apis/files/FileSystemManager)异步读写应用私有目录；应用再启动需重新注册相同模型元数据，校验磁盘后无需重新下载。下载与读取时核对字节数及 SHA-256，只有写完才改成正式文件名。平台存储配额以设备为准。没有可用文件系统或摘要器时返回 `unsupported`，不会转用网络推理。这个接口不提供微信 MediaPipe 桥；微信真机 AppID 和真实模型配额需单独验收。
