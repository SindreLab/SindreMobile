# 通用设备互联设计

## 目标
中国大陆可用、离线优先、简单稳定、跨平台、少依赖。局域网文件传输、近距离分享、局域网聊天是核心验收场景，典型应用手写业务代码不超过 50 行。默认不依赖境外云服务、Google Play Services、FCM 或境外信令/STUN/TURN；国内网络与无互联网环境必须实测。

## 技术路线
- 局域网优先：标准 TCP/HTTP(S)、WebSocket、UDP/mDNS 发现；按平台选择成熟实现，复用 network/hardware，不重复封装底层。优先验证 LocalSend 协议兼容（发现、配对、文件传输），遵守许可证，不将其误作聊天协议。
- 近距离分享：BLE/NFC（仅设备及系统允许时）交换配对信息，优先 Wi-Fi/LAN 传输大文件；不保证系统级 NameDrop。无法近距离配对时提供扫码、连接码或手动地址。BLE 信号强度不是可靠的触碰证明。
- Google Nearby Connections 仅可选适配，不能作为核心依赖；中国大陆 Android 无 GMS 场景必须可用。
- 跨网络复用 SindreLink，后续验证移动端及自建国内中转；不默认依赖公共境外服务。WebRTC/MQTT 等按真实需求扩展。
- 微信小程序受系统网络、监听、域名及后台限制，独立验证；不支持的功能仍可编译并统一提示。可选国内中转需用户知情，不将离线功能静默变成云端功能。

当前实现与验收边界见[附近设备发现与配对](LAN_PAIRING.md)、[局域网单聊和双向文件](NEARBY_CHAT.md)和[LocalSend v2 文件发送与接收](LOCAL_TRANSFER.md)。微信按系统支持浏览；Expo 原生宿主可显式查找和限时公布服务；Expo 模板和安全浏览器可用同一 `nearby.chat` 当面配对传文字与文件，支持离线分页扫码交换邀请和答复、3–8 人固定名单群聊与逐人送达回执、重新配对后的限时文件续传，扫码/轻触标准 NFC 联系人标签、逐件回执的批量发送及用户确认后的剪贴板文字分享；LocalSend 的标准 HTTP 协议接收器已覆盖介绍、注册、按文件批准、上传和取消，标准 Node 宿主已能在双方确认的 TLS 连接上流式收发大文件；有已建立的 SindreLink 隧道时可以显式选定虚拟地址。Android 与 iOS 默认模板均登记了前台 HTTPS 收件宿主，用 `nearby.receive` 显式打开并由双方确认，不会在启动时监听。iOS Apple 原生宿主尚待 Xcode/实体机验收；微信没有默认入站 HTTPS 宿主。未提供手机 VPN 自动入网。三端实体设备、LocalSend 官方客户端互通仍未验收。

## 候选 API（目标，不是全量可调用清单）
```ts
import { nearby } from "sindremobile";
await nearby.scan();
await nearby.select();
await nearby.sendFile(file);
await nearby.sendFiles(files);
await nearby.touchSend(file);
await nearby.scanSend(file);
await nearby.chat();
await nearby.sendText(text);
await nearby.receive();
await nearby.shareClipboard();
```
多设备时支持显式目标或会话，未选目标时打开选择界面；不得静默发送给错误设备。提供发现、配对、消息监听、断开、取消、进度、自动重连、断点续传及明确错误；消息与文件传输共享会话，协议适配独立。

## 产品组件
FileTransfer、TouchTransfer、NearbyChat、DeviceDiscovery、DeviceConnector。默认完整业务流程、权限引导、设备选择、接收确认、进度、失败重试、保存位置、触觉反馈及统一主题。支持局域网聊天、文件与剪贴板分享；[前台一对一语音、视频和屏幕共享](NEARBY_CALL.md)有独立的媒体邀请、双方核对和本机启动按钮。微信无默认通话宿主；iOS 默认模板只能接收共享画面，不提供未签名的整机广播扩展。
```tsx
import { FileTransfer } from "sindremobile";
export default function App() {
  return <FileTransfer />;
}
```

## 安全稳定
设备身份校验、用户确认配对与接收、加密通信、文件完整性检查、路径安全、大小限制、超时与取消、重复消息去重、网络切换恢复；不得自动授权或默认公开设备文件。协议兼容模式的安全边界明确提示。无网络、AP 隔离、组播禁用时提供手动地址/扫码等可行替代，不保证绕过网络限制。

## 结构
src/connect/{nearby,discovery,pairing,transfer,messaging,clipboard,session,security,protocols,components}/；protocols 按需创建 localsend、nearby、sindrelink 适配。底层复用 network/hardware，避免循环依赖及重复实现。

## 研发与验收
P0：同一局域网发现、配对、消息，手动地址回退，Android/iOS/小程序构建与能力报告。
P1：文件传输、聊天、LocalSend 互操作、完整 UI。
P2：近距离分享、剪贴板、可选 Nearby Connections。
P3：SindreLink、屏幕共享、音视频。
真机验证 Android 无 GMS、iOS、中国大陆网络、断网局域网、跨品牌设备、大小文件、并发、断线恢复、权限拒绝、平台不支持及视觉截图。小程序无法直接实现的能力明确标注，不伪造成功。上述为分期验收目标。实装、回环验证、真机验收三者不可等同，以各专项页列出的已验证范围为准。

Android/iOS 模板的大文件前台直传入口为 [nearby.sendDocument / nearby.receive](LOCAL_TRANSFER.md#手机发送一个已选的大文件)；RTC 小文件、Node 流式宿主和真机、官方客户端验收证据分别列在该页。
