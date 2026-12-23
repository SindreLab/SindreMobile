# 在 Expo 使用本机图像分类

这是可选的 **单张 JPEG/PNG 分类**，不是手部跟踪、相机、识别人脸或云服务。没有安装模块时，H5、微信、Expo Go 和普通原生构建仍可使用同一入口，返回 `unsupported`。H5 的已验证分类方式见[浏览器入口](AI_CLASSIFIER.md)。

## 自定义宿主只配置一次

获取 [Google 的 EfficientNet Lite0 INT8 v1](https://storage.googleapis.com/mediapipe-models/image_classifier/efficientnet_lite0/int8/1/efficientnet_lite0.tflite) 并查看[模型及许可](https://huggingface.co/litert-community/MediaPipe-ImageClassifier-EfficientNet-Lite0)。构建前指定该本地文件绝对路径；CLI 不自动下载、不会把模型提交到 Git。生成宿主时核对 5,434,517 字节及 SHA‑256；只有匹配才加入可选 Expo 模块与模型：

```sh
SINDRE_MEDIAPIPE_MODEL=/path/to/efficientnet_lite0_int8.tflite bun run build android
SINDRE_MEDIAPIPE_MODEL=/path/to/efficientnet_lite0_int8.tflite bun run build ios
```

PowerShell 使用 `$env:SINDRE_MEDIAPIPE_MODEL = 'D:\models\efficientnet_lite0_int8.tflite'`。Android Emulator/真机需 API 28+；iOS CLI 输出 Simulator .app 而非真机签名包。Android 使用官方 Tasks Vision 1.5.0，Apple 使用 CocoaPods MediaPipeTasksVision 1.0.1；两者版本线独立。不开启本功能时默认包无这两项运行时依赖。

## 调用

```ts
import { createNativeMediaPipeAI } from 'sindremobile/ai/mediapipe-native'

const ai = createNativeMediaPipeAI({
  allowsUsageMetrics: () => privacySettings.mediaPipeMetricsAccepted,
})
await ai.models.preload()                  // 可选；不阻塞应用启动
const result = await ai.vision.classify(pngOrJpegBytes)
if (result.ok) showCategories(result.value[0]?.categories ?? [])
else showHint(result.message)
await ai.models.clearCache()               // 页面退出或撤销授权时
```

输入是已由应用取得的 JPEG/PNG `Uint8Array`；不读取路径、不申请权限。每图最多 16 MiB，总像素不超过 4000 万；为限制峰值内存，原生解码后最长边最多 2048。结果沿用 `headIndex/headName/categories`。预热并发去重，重复识别复用同一实例，释放与推理串行。没有图或识别失败不会伪造分类结果。

**隐私**：[官方说明](https://developers.google.com/edge/mediapipe/solutions/privacy)区分了本机输入图像与 SDK 可能发送的使用/性能指标。宿主需要展示自己的告知通过真实设置读取授权；不能为方便示例直接置为 true。未获准不会读取模型或构建分类器；如果产品不允许指标出网，请不要启用这个原生 SDK。不要在日志里写图片、识别结果或用户路径。不因拒绝而改用云服务。

## 范围

仅分类，非准确率保证。类型与 JS 生命周期契约、原生编译、模拟器运行、实体手机运行分别记录，不能相互代替。无三端真机性能/发热/功耗验收；实时摄像头与跟踪另验。

## 其他视觉任务

八个视觉任务、帧源与额外的可选模型目录配置见 [AI_TASKS.md](AI_TASKS.md)。iOS/Android 接口存在或编译通过不等于已在物理手机验收。
