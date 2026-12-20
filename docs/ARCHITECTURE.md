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

## API 示例（拟议，非现有接口）
```ts
const client = createClient({ baseURL, timeout: 30000 });
await client.get('/orders');
await client.post('/orders', data);
await client.upload('/files', { file, onProgress });
await client.download('/models/crown.stl', { onProgress });
```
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

