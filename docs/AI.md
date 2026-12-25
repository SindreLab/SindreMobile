# 端侧 AI 设计规范

落地入口：[单张图像分类、模型预热及缓存](AI_CLASSIFIER.md)。原生可选单图分类见 [Expo 原生桥](AI_NATIVE.md)。已实现的包根入口、平台配置及尚未验收的边界见下文。


新增的视觉、视频跟踪、音频及文本 API、真实平台与限制见 [本地 AI 任务手册](AI_TASKS.md)。[OCR、文档扫描、抠图、降噪与服务化 AI](AI_OPTIONAL_TASKS.md) 为可选扩展，不影响默认应用大小。

## 技术选型
优先采用新版 Google MediaPipe Tasks，Android/iOS 使用原生 SDK 并验证 Taro/React Native 桥接。LiteRT 用于按需扩展自定义模型，LiteRT-LM 后期评估；不默认引入重复推理引擎。云端 AI 使用统一服务接口，供应商密钥留在服务端。微信小程序独立验证，不支持时仍可编译并统一警告；云端替代必须明确告知并取得用户授权。

## 极简调用

应用入口只绑定一次使用的后端。下面是 H5 的本地视觉示例；原生将 `createWebVision` 换为 [原生 SDK](AI_TASKS.md) 的 `createNativeVision`，并使用 `platform: 'native'`。可选 `classifier`、`language`、`speech`、`assets` 各自独立，不因导入包根而加载权重或请求权限。

```ts
import {ai} from 'sindremobile'
import {createWebVision} from 'sindremobile/ai/vision-web'
const runtime=createWebVision(()=>import('@mediapipe/tasks-vision'),{maxHands:2,confidence:.7})
const unbind=ai.configure({platform:'h5',vision:runtime})
// 部署好本地 wasm 和模型后，在离开整个应用时可 unbind()；调用方仍负责释放自己创建的运行时。
```

业务代码不判断平台，只按 `Result` 处理未配置、拒绝授权、取消或失败：
```ts
import { vision, speech, audio, nlp, ai } from "sindremobile";
const result = await vision.detectHand(image); // H5 图像或画布；原生 JPEG/PNG 字节
const captured = await vision.detectHand();
const session = await vision.trackHand(result => draw(result.landmarks));
if (session.ok) { session.value.stop(); await session.value.finished }
```
单次输入、无输入时打开精致识别界面、实时跟踪三种模式。实时会话支持取消、停止、错误反馈和页面退出自动清理。maxHands、confidence 及设备选择在宿主创建任务时设置；底层不支持的逐调用覆盖不会伪装成已实现。

包根入口：vision.detectFace/getFaceLandmarks/detectHand/detectGesture/detectPose/detectObject/classify/segment/embed；audio.classify；speech.recognize；nlp.classify/embed。按实际 SDK 能力验证，非 MediaPipe 原生支持任务按需选择独立实现，不伪造支持。

## 可视化组件
HandTracker、FaceTracker、PoseTracker、ObjectDetector 在已配置的 H5/原生宿主提供摄像头切换、识别覆盖、权限提示和释放；小程序显示不可用。请从 [宿主示例](AI_TASKS.md) 注入 runtime（H5）或 host（Expo），也可在应用配置好 VisionTrackerProvider，让页面只写组件。
```tsx
import { HandTracker } from "sindremobile";
export default function App() {
  return <HandTracker />;
}
```

## 模型管理
默认参数、按需预热、显式离线下载与完整性校验、已选模型实例复用。H5 默认 CPU，可选择 GPU；原生目前使用 CPU，尚不声称按设备自动选取最优后端。支持预打包离线模型及下载进度、取消、版本和许可检查。包根 API：ai.models.download/getAll/remove/preload/register/clearCache。preload 按任务名（如 hand、text、classifier），download/remove 按已注册资产 id。register 在已绑定的 assets 仓库返回 Result 包裹的可缓存 ModelAsset，将它交给所选引擎才能使用该权重。clearCache 默认只清内存；需要同时清应用专属磁盘缓存时传 {persistent:true}。默认本地推理，不擅自上传图像或音频。微信没有内置 MediaPipe 后端；应用可显式绑定 [微信离线模型仓库](AI_TASKS.md#微信只保存模型不假装有本地推理后端) 或自己的已校验仓库，独立注册、下载、清理资产。清空仓库不等于微信已能本地推理。未绑定或平台不支持磁盘时返回 `unsupported`，不会误报已清理；重复清空已空仓库可安全重试。

## 性能与验收
原生层尽量直接处理摄像头帧，减少跨 JS 桥数据传输；自动跳帧和背压，按设备调整频率，安全共享摄像头，退出自动释放。验证三端构建、真机帧率/延迟/内存/耗电、模型大小、权限拒绝、离线、取消及降级；视觉组件须真实截图验收。

## 目录
src/ai/vision/{face,hand,gesture,pose,object,classification,segmentation,embedding}/
src/ai/{audio,text,speech,models,runtime,components}/
runtime/mediapipe/ 隔离原生桥接；models/ 管理 registry/download/cache/loader；复用已有 graphics、media、speech、vision 公共入口，禁止重复实现。具体内部目录按实际需求创建。

官方参考：https://ai.google.dev/edge/mediapipe/solutions/guide
多应用、SSR 或并行测试可调用 createAIWorkspace() 获取独立实例，避免跨请求共享配置。未验内容、具体宿主权重选装与设备限制以任务手册和集中验收记录为准。
