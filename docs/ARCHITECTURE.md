# 架构与技术选型

状态：候选方案，尚未完成真机验证。

## 目录规划
```text
src/
  ui/ theme/ animation/ gesture/
  graphics/ (canvas, svg, image, chart, three)
  media/ (audio, video, stream, player)
  hardware/ (camera, bluetooth, wifi, nfc, usb, sensor, location, haptics, biometric, device)
  network/ (http, websocket, sse, webrtc, mqtt, tcp, udp, transfer, auth)
  storage/ (cache, database, secure, filesystem)
  system/ (permission, notification, lifecycle, background, capability)
  app/ ai/ utils/ adapters/
examples/ tests/ docs/
```
目录按实际实现创建，不提前堆积空模块。

## 技术候选
Taro + React + TypeScript，Bun 包管理（若原生构建工具不兼容则记录例外）。优先 Taro 内置 API；UI 考察 NutUI React，图形考察 Taro Canvas、RN Skia、Three.js 等平台实现。每方向尽量一个成熟依赖，原生扩展按需引入。不得假定 RN 和小程序组件兼容。备选 Expo + Taro 分端方案、uni-app x。

## 统一网络客户端（真机验收待完成）
```ts
import { createClient } from 'sindremobile';
const client = createClient({ baseURL, timeout: 30000 });
await client.get('/orders');
await client.post('/orders', data, { idempotencyKey: operationId });
await client.upload('/files/new-upload', { file, protocol: 'tus', onProgress });
await client.download('/models/crown.stl', { onProgress });
```
示例的写操作要求后端接受业务幂等键；tus 上传要求后端已分配专用空资源，微信改用默认 multipart。配置与平台边界见[统一客户端](HTTP_REQUEST.md)和[文件传输](FILE_TRANSFER.md)。

与 SindreJS 对齐命名、参数、错误和返回结构；平台实现独立。使用类型化能力检测和明确的不支持错误。允许底层参数透传和局部主题覆盖。模块按需导入，不强制加载全部依赖。

## 兼容矩阵
初始所有能力标记为待验证。后续记录 Android/iOS/微信基础库版本、设备、权限、直接支持/适配支持/不支持、测试证据。不得将操作系统能力等同于 Taro API 支持。

## 安全
最小权限、HTTPS、敏感凭据安全存储、日志脱敏；医疗数据不进入普通日志和测试样例。平台权限不足时明确提示，禁止绕过系统限制。

## API 易用性设计（强制）
以人的任务为入口：获取数据、播放音频、查看模型、连接设备，而非管理内部对象。采用合理默认值、自动初始化、自动清理及可选配置。一次全局配置可以复用，不要求每次调用重复配置。简单 API 与高级扩展共存，不强制业务依赖复杂抽象。

拟议调用示例（尚未实现，最终命名需与 SindreJS 对齐）：
```ts
await http.get('/orders');
await http.post('/orders', data);
await audio.play(url);
await video.play(url);
await camera.takePhoto();
await haptics.light();
await storage.set('theme', 'dark');
await bluetooth.connect(deviceId);
```
声明式组件直接接收资源，例如 ThreeViewer 的 src 属性；不要求使用者手动创建渲染器、场景和相机。交互权限和资源生命周期仍遵守平台约束。

## 应用创建与构建 CLI（拟议）
提供统一 CLI，隐藏非必要的构建细节，支持默认模板、主题、路由、平台配置和依赖检查。
```sh
bunx sindremobile create MyApp
cd MyApp
bun run dev
bun run build android
bun run build ios
bun run build weapp
bun run build all
```
命令为设计目标，尚未实现。build all 应检查各平台环境，报告各平台独立结果，不得静默跳过失败。iOS 原生编译需要符合要求的 macOS/Xcode 环境或远程构建节点；发布签名及微信审核仍遵守平台要求。支持 doctor 环境检查、清晰错误提示、构建产物目录及可选高级配置。

## 视觉设计系统
美感、易用性、扩展性为核心目标。以统一设计变量驱动色彩、字体、间距、圆角、阴影、材质、动画与触觉；默认主题应完整覆盖页面及组件状态。提供主题切换、局部覆盖和底层扩展，适配安全区、屏幕尺寸、系统字体、深浅色和平台交互习惯。以实际截图和交互证据评审，不以组件数量或主观评分代替验收。

目录结构以 [STRUCTURE.md](STRUCTURE.md) 为准，按实际功能创建目录，避免空模块和过度拆分。

## 一次编写、多端生成与兼容性
同一业务源码通过统一构建命令生成 Android、iOS、微信小程序。统一设计变量、API 和交互语义，平台适配层隔离不兼容依赖。构建期选择平台实现或安全替代模块，确保可选能力缺失不阻断编译。运行期能力检测区分 unsupported、permission_denied、unavailable 与 execution_failed；统一警告包含能力、平台、原因、替代方案，支持开发日志与用户友好提示，去重且不泄露敏感数据。可用替代方案优先，否则返回明确不可用结果或类型化错误；不可伪造成功。必需能力可由应用显式声明，缺失时阻止相关业务操作并明确报告。真正的语法、依赖、签名及工具链错误仍应正常失败。具体接口和构建解析机制待 P0 实测。

端侧 AI 优先采用 MediaPipe Tasks，统一单次识别、实时跟踪、可视化组件与自动模型管理；具体 API、平台适配、性能及验收规范以 [AI.md](AI.md) 为准。先验证原生桥接与三端降级，再按需实现，LiteRT/LiteRT-LM 后续扩展。

设备互联以中国大陆可用、离线优先、通用标准、简单稳定为原则；局域网文件传输、近距离分享、聊天为核心验收场景。优先标准局域网通信及 LocalSend 兼容，Google Nearby Connections 仅可选，跨网复用 SindreLink；禁止核心功能依赖 GMS 或境外服务。统一 API、组件、平台降级及验收详见 [CONNECT.md](CONNECT.md)。

通用会员系统作为独立可选能力，提供认证、用户中心、会员权益、支付订阅及产品级组件；服务端负责真实权益和支付校验，遵守平台支付政策，国内可用且不引入无关依赖。详细 API、架构与验收见 [MEMBERSHIP.md](MEMBERSHIP.md)。

通用能力优先于垂直业务：核心库只沉淀可自由组合的基础能力和跨行业业务组件；商城等常见应用通过可编辑源码模板提供，不建立独立 Commerce 大模块，不内置垂直业务规则。模板按需生成，不增加核心运行时依赖。详见 [APP_TEMPLATES.md](APP_TEMPLATES.md)。
