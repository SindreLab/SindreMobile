# 端侧 AI 设计规范

落地入口：[单张图像分类、模型预热及缓存](AI_CLASSIFIER.md)。原生可选单图分类见 [Expo 原生桥](AI_NATIVE.md)。其余候选 API 仍是设计目标。


新增的视觉、视频跟踪、音频及文本 API、真实平台与限制见 [本地 AI 任务手册](AI_TASKS.md)。

## 技术选型
优先采用新版 Google MediaPipe Tasks，Android/iOS 使用原生 SDK 并验证 Taro/React Native 桥接。LiteRT 用于按需扩展自定义模型，LiteRT-LM 后期评估；不默认引入重复推理引擎。云端 AI 使用统一服务接口，供应商密钥留在服务端。微信小程序独立验证，不支持时仍可编译并统一警告；云端替代必须明确告知并取得用户授权。

## 极简调用（候选 API）
```ts
import { vision, speech, audio, nlp, ai } from "sindremobile";
const result = await vision.detectHand(image);
const captured = await vision.detectHand();
const session = await vision.trackHand(result => console.log(result.landmarks));
session.stop();
await vision.detectHand(image, { maxHands: 2, confidence: 0.7, device: "auto", model: "default" });
```
单次输入、无输入时打开精致识别界面、实时跟踪三种模式。实时会话支持取消、停止、错误反馈和页面退出自动清理。高级参数可选。

候选接口：vision.detectFace/getFaceLandmarks/detectHand/detectGesture/detectPose/detectObject/classify/segment/embed；audio.classify；speech.recognize；nlp.classify/embed。按实际 SDK 能力验证，非 MediaPipe 原生支持任务按需选择独立实现，不伪造支持。

## 可视化组件
HandTracker、FaceTracker、PoseTracker、ObjectDetector 默认提供摄像头切换、识别结果绘制、置信度、权限引导、主题、异常提示及资源管理。
```tsx
import { HandTracker } from "sindremobile";
export default function App() {
  return <HandTracker />;
}
```

## 模型管理
默认模型、默认参数、自动缓存、按需下载与完整性校验、设备后端自动选择、模型实例复用。支持预打包离线模型及下载进度、取消、版本和许可检查。候选 API：ai.models.download/getAll/remove/preload/register/clearCache。默认本地推理，不擅自上传图像或音频。

## 性能与验收
原生层尽量直接处理摄像头帧，减少跨 JS 桥数据传输；自动跳帧和背压，按设备调整频率，安全共享摄像头，退出自动释放。验证三端构建、真机帧率/延迟/内存/耗电、模型大小、权限拒绝、离线、取消及降级；视觉组件须真实截图验收。

## 目录
src/ai/vision/{face,hand,gesture,pose,object,classification,segmentation,embedding}/
src/ai/{audio,text,speech,models,runtime,components}/
runtime/mediapipe/ 隔离原生桥接；models/ 管理 registry/download/cache/loader；复用已有 graphics、media、speech、vision 公共入口，禁止重复实现。具体内部目录按实际需求创建。

官方参考：https://ai.google.dev/edge/mediapipe/solutions/guide
除上文链接列出的范围外，不应把候选接口视为已实现。
