# 权限与应用内辅助操作

## 统一授权

以下入口只应在用户操作时调用。读取当前状态不会弹窗；已授权不会重复询问。相机、麦克风、位置、蓝牙支持按单项或列出的批量处理：

```ts
import { permission } from 'sindremobile'

const status = await permission.getStatus('camera')
const ready = await permission.requestAll(['camera', 'microphone'])
if (ready.ok) await openRecording()
```

批量检查全部名称、去重，逐个按需请求，首次失败或取消立即停止后续权限。已授予的前项不撤销；可再用 `getStatus` 检查实际状态。读取返回 `state: granted / denied / not_requested / unknown`、`source` 与下一步建议 `next`。原生宿主明确报告时另有 `restriction: refused / blocked`，不能从未知状态推断永久拒绝。已拒绝时默认不再弹窗；不会自动进入设置。用户主动选择时，可直接使用平台默认中文确认：`await permission.ensure('camera', {promptSettings:true})`。需要自有视觉样式时：

```ts
const result = await permission.ensure('camera', {
  confirmSettings: (name, state) => showSettingsConfirmation(name, state),
  signal: cancelController.signal,
})
if (result.ok) await openScanner()
```

回调必须由业务展示实际授权说明和「去设置」操作，用户确认才返回 true。设置页实际返回后重新读状态，仍未允许就终止，不循环弹窗。取消只中止未来步骤，正在由操作系统展示的授权弹窗仍由用户关闭，库不代点。微信小程序根据 scope 或系统授权设置入口处理；独立 Android 使用系统权限，iOS 可绑定权限宿主。CLI 默认 Expo CameraHost 已复用 Camera 的相机和麦克风权限函数，检查不会开启摄像头/麦克风。蓝牙和定位按现有 [WIRELESS.md](WIRELESS.md) 配置。H5 未统一实现这些系统授权入口，保留浏览器自身授权与页面提示。

## 系统辅助偏好与设置

```ts
import { accessibility } from 'sindremobile'
const prefs = await accessibility.getStatus()
if (prefs.ok && prefs.value.reduceMotion === true) useReducedMotion()

// 在用户点击“系统无障碍设置”后调用；真实离开并返回应用后才返回最新偏好。
const updated = await accessibility.openSettings()
```

Android / iOS 可读取系统公开的屏幕阅读器和减少动效偏好，两项中未报告的一项为 `null`，不是关闭。H5 只在浏览器支持时返回减少动效；微信不猜测系统偏好。打开**系统无障碍页**仅限能处理该 Intent 的前台 Android；iOS / H5 / 微信返回 `unsupported`。可传 `{signal, timeoutMs}` 取消等待或设置上限，不会自动重开设置页。这里不读取服务名称、没有系统辅助服务、不代替用户开启任何权限。依据：[RN AccessibilityInfo](https://reactnative.dev/docs/accessibilityinfo)、[Android 公开设置 Intent](https://developer.android.com/reference/android/provider/Settings#ACTION_ACCESSIBILITY_SETTINGS)。

## 应用内辅助操作

`automation` 适于本应用自己的业务控件和明确注册的操作，不搜索任意系统页面，不注入屏幕点击。支持控件 ID 或已测量范围中唯一控件的坐标。业务无需写第二套操作算法，直接注册已有点击、滑动、导航、普通输入处理函数：

```ts
import { automation } from 'sindremobile'

// 页面挂载时注册；卸载调用 unregister()。
const unregister = automation.register({
  id: 'preview-order', text: '预览订单',
  tap: (_unused, signal) => previewOrder({signal}),
})
const enabled = await automation.enable({
  confirm: () => showAssistConfirmation(),
  onState: running => showAssistStatus(running),
})
if (enabled.ok) await automation.tap('preview-order')
// 可见停止按钮：automation.stop()；退出页面时注销控件。
```

`enable` 必须由用户确认，并由应用保持可见运行状态及停止入口。默认会话 5 分钟，可设置 1 秒至 1 小时；失去前台、超时、停止即释放监听并取消信号。业务异步处理需要尊重该信号；已经完成的真实操作不可假称撤回。控件限定自身声明的能力，未注册的方法返回 `unsupported`，重复文字或重叠坐标不擅自猜测。支持 `tap/doubleTap/longPress/swipe/scroll/find/tapText/input/back/home/screenshot/openApp/isEnabled/enable/stop`。其中 `back/home` 是应用自身路由、`screenshot` 只接受宿主明确绑定的**自身可采集视图**，需要授权时由宿主询问；都不是无条件调用系统全局动作。禁止注册系统授权确认、支付确认、密码等敏感输入作为自动化控件。 `openApp` 复用应用管理已声明的 ID，仅交给平台入口并结束辅助会话，不保证目标启动完成。

| 能力 | Android / iOS | 微信 | H5 |
|---|---|---|---|
| 本应用内注册控件 | 可用前台生命周期及注册回调 | 需有已观察到的真实前台生命周期，未知时拒绝 | 可用可见性及注册回调 |
| 应用自身视图截图 | 宿主提供自己可采集的视图接口后 | 同左 | 同左 |
| 打开声明的应用 | 系统应用链接或 Android 可选应用宿主 | 已声明小程序目标 | 已声明 HTTPS 页面 |
| 跨应用各位置注入、全局 Home、屏幕读取、输入法接管 | 本通用库不安装辅助服务、不默认支持 | 不支持 | 不支持 |

Android 公共 `AccessibilityService` 是特殊授权与分发政策能力：只有具备相应业务资格、明确披露并获得用户同意的独立应用才可评估启用，需要专门服务配置、可见状态及停止，不能作为通用自动运行助手。此版本没有通用 Android AccessibilityService；[显式选装的 Android 系统录屏](SCREEN_RECORDING.md)逐次使用 MediaProjection、可见通知和独立停止入口，不授予跨应用手势、文字搜索或静默截屏能力；iOS 与微信也无通用公共跨应用输入接口。开发测试使用显式注册的合成业务回调，不访问系统界面、实际用户资料或目标应用。

官方依据：[React Native PermissionsAndroid](https://reactnative.dev/docs/permissionsandroid)、[React Native Linking](https://reactnative.dev/docs/linking)、[Expo Camera](https://docs.expo.dev/versions/v58.0.0/sdk/camera/)、[Google Play AccessibilityService](https://support.google.com/googleplay/android-developer/answer/10964491)。
