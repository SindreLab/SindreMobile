# 前台定位与系统动作

用户点按钮，业务调用一次，拿到 `Result<T>`。导入 SDK、打开页面不会读取位置、打开分享面板、拨号或改动剪贴板。这些能力不需要地图密钥，也不会向 SindreMobile 的服务器发送内容。

```ts
import { location, phone, clipboard, share } from 'sindremobile'

// 在用户点击定位时调用；示例 UI 只使用所需字段，不记录坐标。
const result = await location.get()
if (result.ok) showOnMap(result.value.latitude, result.value.longitude)
else showNotice(result.message)

// 各自绑定到对应的按钮，不要在加载页面时串行运行。
const dial = (selectedNumber: string) => phone.call(selectedNumber)
const copy = (text: string) => clipboard.copy(text)
const sendText = (text: string) => share.text(text)
const sendFile = (picked: import('sindremobile/storage/file').MobileFile) => share.file(picked)
```

| 能力 | H5 | 微信小程序 | 原生 Android / iOS |
|---|---|---|---|
| `location.get({ timeoutMs? })` | 安全上下文，浏览器单次前台定位 | `wx.getLocation({type:'wgs84'})` | 可选 Expo Location，绑定后使用 |
| `phone.call(number)` | 点击打开系统 `tel:` 处理程序 | `wx.makePhoneCall` 的系统确认 | React Native Linking 交给系统拨号器 |
| `clipboard.copy(text)` | 系统允许写入且网页为安全上下文 | `wx.setClipboardData` | 可选 Expo Clipboard |
| `share.text(text)` | 支持 Web Share 的浏览器 | 不支持任意文本的同语义分享；不改为读取剪贴板或私发 | React Native Share 系统面板 |
| `share.file(file)` | 选取的 `{name, blob}`；浏览器必须支持文件级 `canShare` | `wx.shareFileMessage`，传平台本地临时文件 | 可选 Expo Sharing，传 `file:///` 本地 URI |

**位置字段：** `{ latitude, longitude, accuracy, crs: 'WGS84' }`。精度以米计；平台未提供则为 `null`。经纬度越界、缺失或非有限均失败；真正的 `0,0` 不会被误判。默认等待位置 15 秒，可调整到 1–120000 毫秒；权限提示由用户和操作系统控制。无后台监听、无位置缓存、不会自动切换高德或换算坐标。真实设备的坐标、精度和无 GMS 场景需单独验收。

**系统动作：** 拨号只收普通号码（3–15 位，可带 `+`、空格、括号和连接号），不执行服务码或传入的 URI。分享只将用户选的内容交给系统选择器，不传远程文件 URL，不代为选择接收人。成功仅指平台接受了请求，**不表示电话已接通或分享已送达**；部分平台也不报告用户是否关闭了面板。没有系统处理程序时，H5 并不总能获知结果。库只写剪贴板，不读取内容。两次同时点击拨号/分享不会打开两个系统面板。

**失败处理：** 所有平台均返回 `{ok:false,reason,message}`，原因分为 `unsupported`、`permission_denied`、`cancelled`、`unavailable` 或 `execution_failed`。不要因设备不支持而中断页面其他功能。允许用户稍后自行重试；不静默跳转设置、不自动补发文件。

### 微信与原生接入

微信按平台要求在宿主 `app.json` 声明业务实际使用的 `requiredPrivateInfos: ["getLocation"]` 和 `permission["scope.userLocation"].desc`，并完成所需的隐私声明/平台准入。SDK 不假代替开发者申请，也不在首页默认弹窗。

原生拨号和文本分享内置于 React Native；其余三个官方 Expo 模块**按需**装在自己的原生宿主，无相关业务时不必安装。按当前 Expo SDK 锁定匹配版本，在原生入口绑定自己使用的模块：

```ts
// native host only: npx expo install expo-location expo-clipboard expo-sharing
import * as Location from 'expo-location'
import * as Clipboard from 'expo-clipboard'
import * as Sharing from 'expo-sharing'
import { setExpoLocationHost } from 'sindremobile/hardware/location'
import { setNativeActionHosts } from 'sindremobile/system/actions'

setExpoLocationHost(Location)
setNativeActionHosts({clipboard: Clipboard, sharing: Sharing})
```

按业务填写 iOS 的 `NSLocationWhenInUseUsageDescription` 和 Android 使用期间的定位权限。无需后台定位权限；不主动提升精度、不自动打开系统设置。原生定位调用仅在前台执行；已拒绝的权限不会循环弹窗。选装模块未绑定时，对应调用明确返回 `unsupported`。H5 和微信不需要也不加载这些原生模块。

### 如何复测

- `node --test tests/location-system.test.mjs`（或 `bun test tests/location-system.test.mjs`）：模拟授权、取消、无能力、重复点击、超时和迟到回调，模拟系统拨号、分享、复制；不接触真实数据。
- 安装仓库及 `qa/` 的锁定依赖后，`node qa/location-system.mjs`：从 CLI 新建消费项目，用根包接口编译微信/H5。Chromium 仅访问本机回环，模拟坐标和授权状态，分享/复制在测试替身中完成，号码校验不会打开拨号器；可通过 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指向已安装的 Chromium。
- 安装 `templates/expo/` 锁定依赖后，`node qa/location-system.mjs --native`：验证 Android/iOS 的 Hermes 构建和原生条件入口，不依赖模拟器/KVM。这不是实体手机、微信 AppID 或系统权限弹窗实测。

官方接口：[Web Geolocation](https://www.w3.org/TR/geolocation/)、[Web Share](https://www.w3.org/TR/web-share/)、[微信定位](https://developers.weixin.qq.com/miniprogram/dev/api/location/wx.getLocation.html)、[微信文件分享](https://developers.weixin.qq.com/miniprogram/dev/api/share/wx.shareFileMessage.html)、[React Native Share](https://reactnative.dev/docs/share)、[Expo Location](https://docs.expo.dev/versions/latest/sdk/location/)、[Expo Clipboard](https://docs.expo.dev/versions/latest/sdk/clipboard/)、[Expo Sharing](https://docs.expo.dev/versions/latest/sdk/sharing/)。
