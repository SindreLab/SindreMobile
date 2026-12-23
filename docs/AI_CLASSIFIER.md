# 在 H5 中对一张图片进行本地分类

已有 Canvas 或图片元素时，直接传入即可。默认用 CPU 返回三个候选类别，不会打开相机、读取相册、上传图片或转用云服务。**只在启用这个功能的 Web 应用里安装 SDK**；普通 SindreMobile 应用不增加 MediaPipe、WASM 或模型依赖。

## 准备资源

1. 在分类页面的 `<head>` 最前面加入 `<meta http-equiv="Content-Security-Policy" content="connect-src 'self'">`。Google 的[官方隐私说明](https://developers.google.com/edge/mediapipe/solutions/privacy)区分了本地处理的图像与 SDK 的使用统计；浏览器的同源策略会阻止后者发往第三方。缺少这条可验证的策略时，本适配器直接返回 `unavailable`，不读模型或加载 SDK。如果主页面需要跨域 API，可将分类功能单独放在同源页面，只约束这个页面。已有仅 HTTP 响应头策略的站点可添加等价的 meta 声明，不要放宽已有策略。
2. 在使用 H5 的业务项目中运行 `bun add @mediapipe/tasks-vision@1.5.0`。
3. 将该版本包内的 `wasm/` 目录作为本应用的静态资源发布到 `/mediapipe/wasm/`；保留文件名，不要让 SPA 路由把 WASM 请求重写为 HTML。
4. 从 [Google 的版本 1 下载地址](https://storage.googleapis.com/mediapipe-models/image_classifier/efficientnet_lite0/int8/1/efficientnet_lite0.tflite)取得 EfficientNet-Lite0 INT8，发布为同源 `/models/efficientnet_lite0_int8.tflite`。此文件 5,434,517 字节，SHA-256 为 `bc2ffe19c1118de0c0c2a9088992da5589722656e0fba81421385300a4a34b16`。仓库不附带模型；可在[模型卡](https://huggingface.co/litert-community/MediaPipe-ImageClassifier-EfficientNet-Lite0)查阅来源和许可。
5. 在 HTTPS 或 localhost 打开应用。可用 `wasmRoot` 和 `modelPath` 覆盖两个同源路径。SDK 与 WASM 必须同版本，模型校验不通过时不会启动推理。

## 使用

```ts
import { createMediaPipeAI } from 'sindremobile/ai/mediapipe-web'

const { vision, models } = createMediaPipeAI(() => import('@mediapipe/tasks-vision'))

// 放在用户明确要求识别的入口。也可以在用户进入此工具时显式预热。
async function classifyCanvas(canvas: HTMLCanvasElement) {
  const result = await vision.classify(canvas)
  if (!result.ok) return { notice: result.message }
  return { categories: result.value[0]?.categories ?? [] }
}
```

`createMediaPipeAI` 和 `models.getAll()` 不触发加载。第一次 `classify` 自动准备模型，也可以先 `await models.preload()`：两次并发预热共用一个实例。状态是 `idle → loading → ready`；加载失败是 `failed`，下一次调用可重试。`getAll()` 提供模型 ID、版本、许可来源、大小和当前状态。

同一模型的推理按序执行。`await models.clearCache()` 在已开始的推理结束后关闭实例，取消排队结果，但保留模型登记；离开使用此工具的页面或销毁应用时显式调用。缓存仅在当前应用实例内，不保证重启后无需读取模型。这里没有后台自动下载、摄像头、视频流或默认云备用。

默认 `maxResults: 3`、`device: 'CPU'`；请求的 GPU 能否运行取决于设备与模型，不会把未经实测的配置表示为已支持。官方单张分类本身是同步计算；这个异步接口能串行调度，不等于推理已移到 Web Worker。不适合直接用于高频逐帧回调。参见 [Google MediaPipe Image Classifier](https://developers.google.com/edge/mediapipe/solutions/vision/image_classifier)。

## 需要其他模型或宿主

- `models.register({ id, version, license, size, sha256, load })` 注册自己的分类模型；`load(signal)` 必须返回字节，接收取消信号。指定模型时：`vision.classify(image, { model: id })`。模型不存在会返回 `unavailable`，不会悄悄换模型。替换版本先 `await models.remove(id)`，再登记新版本。
- 需要接原生 SDK 时从 `sindremobile/ai` 导入 `createAI`、`VisionBackend`、`ModelAsset`。后端实现 `available()`（返回布尔或一条平台配置提示）与 `open(bytes, signal)`，返回具有 `classify(image)` 和 `close()` 的会话。不依赖浏览器 DOM。
- H5 使用 Google 官方 Web 模型推理。微信小程序不使用该后端；Android/iOS 可按需构建[原生分类模块](AI_NATIVE.md)，无后端时返回 `unsupported`，不申请权限、不读模型、不上传。不能据此宣称三端或手机真机识别通过。

## 怎样验收

[一次真实浏览器记录](../qa/ai/evidence/chromium-linux.json)：Linux Chromium 的公开入口与同版本官方 SDK 对两张合成图的输出完全相同；两次 SDK 统计尝试均被同源策略阻止，实际外连为零。Android/iOS 设备速度与识别效果不可从这次结果外推。

Node 和 Bun 单测覆盖并发预热、损坏模型、缓存清理、并发移除及错误传播。真实浏览器验收通过公开入口，使用合成的纯色图和棋盘图与**同一模型、同一版本官方直调**比较完整输出，并核查重复推理、模型加载次数以及外部请求。它检验接线正确，不是物体识别准确率或临床指标。

```sh
(cd qa/ai && bun install --frozen-lockfile --ignore-scripts)
node --test tests/ai-models.test.mjs
bun test tests/ai-models.test.mjs
SINDRE_AI_TEST_MODEL=/path/to/efficientnet_lite0_int8.tflite \
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chrome node qa/ai/browser.mjs
```
