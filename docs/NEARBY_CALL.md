# 两人语音、视频与共享画面

同一局域网的两人用 `nearby.call`，先核对同一个码、同意**这次用途**；之后才可以点击按钮打开本人的设备。通话邀请和普通文字聊天的邀请不通用。没有公共信令、STUN/TURN、自动拨号、录制或远控。没有配对时不会申请摄像头、麦克风、屏幕权限。

```ts
import { nearby } from 'sindremobile/connect'

const result = await nearby.call({
  mode: 'video',                     // audio：语音；video：双向音视频；screen：发起者单向共享画面
  invite: pastedInvite || undefined, // 发起方不填；接收方明确选同一用途
  exchange,                          // 复用 nearby.chat 的当面交换界面，也支持分页二维码
  confirm: ({ code, mode, role }, signal) => showPurposeAndCompare(code, mode, role, signal),
})
if (!result.ok) return showNotice(result.message)
const session = result.value
showRemoteStream(session.remoteStream)  // Web：video.srcObject；原生：RTCView 的 streamURL
onStartButton(async () => {              // 系统屏幕选择器要求在真实点击内调用，不要自动启动
  const started = await session.start()
  showNotice(started.ok ? session.state : started.message)
})
onStopButton(session.stop)                // “结束通话 / 停止共享”在整个会话中保持可见
onLeavePage(session.stop)
void session.ended.then(clearRemoteView)
```

`exchange` 的最小契约见[当面邀请与答复](NEARBY_CHAT.md#邀请与加入)。邀请方展示自己的信令并返回对方答复；答复方仅展示自己的信令。信令可能带局域网地址，不存日志。核对成功仅表示此会话对应选中的对端，不证明其真实姓名。`timeoutMs` 限制配对（默认 120 秒）；`signal` 取消等待或结束**已经建立的**通话。屏幕分享仅传画面，没有系统声音、麦克风和反向摄像头。

| 宿主 | 语音 / 视频 | 发起共享画面 | 接收共享画面 |
|---|---|---|---|
| 安全上下文浏览器（HTTPS / localhost） | WebRTC + getUserMedia，须授权 | 系统支持 getDisplayMedia 时每次由用户选择 | 接收方无需摄像头或屏幕权限 |
| 默认 Android Expo 模板 | 已接入锁定的 react-native-webrtc | MediaProjection 系统选择器 + 官方前台服务和持续通知；需开发构建 | RTCView |
| 默认 iOS Expo 模板 | 已接入锁定的 react-native-webrtc | **不支持**：默认模板不含随 App 签名分发的 ReplayKit 广播上传扩展 | RTCView |
| 微信小程序 / 没有媒体宿主 | 明确返回 unsupported，不改用云端或截图 | 不支持 | 不支持 |

`nearby.getCallCapabilities()` 仅返回 `audioVideo/shareScreen/viewScreen`，用于决定显示哪些按钮；这不是权限、联网或真机验收。`session.state` 是本机状态：ready / starting / sending / viewing / closed；`sending` 表示系统已接受轨道，不代表对端一定听到或看到了内容。浏览器需按自身自动播放策略在用户操作内播放远端媒体，避免本地声音回授。对端拒绝、权限拒绝、配对超时、媒体源结束或页面关闭时不会录制、回退公网或自动重启；只有显式用户操作可以再试。

### 自建原生宿主与验收

默认 Expo 项目无需自行注册；自建宿主按模板登记 `configureNativeChat` 和 `configureNativeCall`（均只登记工厂），硬件仍由系统授权。自建 iOS 宿主只有在已正确配置并签名 ReplayKit 广播上传扩展、App Group、系统选择器和可停止的广播后，才可向 `captureDisplay` 提供该能力。绝不能改用背景截图或假装有授权。Android 模板的 Expo 插件仅登记已锁定版本提供的 MediaProjection 前台服务，不在启动时开启它。参考[原生 WebRTC 平台文档](https://github.com/react-native-webrtc/react-native-webrtc/tree/155.0.2/Documentation)和[浏览器屏幕采集规范](https://www.w3.org/TR/screen-capture/)。

安装 qa/connect 的锁定依赖后，运行 `node qa/connect/call-session.mjs` 验证两个仅绑定 127.0.0.1 的独立 WebRTC 实例：三种模式的远端 RTP 标志、拒绝前零采集和结束后释放。它不采集真实设备，也不声称验证音质或解码。

在已安装本仓及 qa/ 锁定依赖的环境运行 `node qa/nearby-call.mjs`（可用 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指定 Chromium）。用两个独立的本机浏览器上下文、静音与合成画面验证真实 RTP 到达和解码，检查双端拒绝 / 停止，和系统授权迟到后的释放。模拟设备和浏览器不替代 Android/iPhone 实际相机、扬声器、系统选屏等验收。不是跨网手机 VPN：已有受管隧道的可选接入及缺失的手机数据面另见 [SindreLink 边界](LOCAL_TRANSFER.md)。
