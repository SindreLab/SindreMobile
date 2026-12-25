# 设备控制与外设

业务只在用户点击后调用，不在导入时扫描、开灯或读设备。可选驱动没装时仍可打开页面；检查返回值 `ok`，失败可直接显示 `message`。这些常用设备控制接口不读取序列号或在后台采集；[用户主动的本地录屏](SCREEN_RECORDING.md)是必须另外选装、逐次确认的独立能力。

## 从两行开始

```ts
import { device, haptics, screen, flashlight, usb, infrared } from 'sindremobile'

const battery = await device.getBattery()
if (battery.ok) showPercent(Math.round(battery.value.level * 100))
```

| 目标 | 示例 | 返回语义 |
| --- | --- | --- |
| 查看设备类型 | `await device.getInfo()` | 平台，以及系统确实给出的版本和可选机型；网页不猜真实系统或型号 |
| 查看电量 | `await device.getBattery()` | 0–1 比例及 charging/discharging/full/unknown，未知电量不报 0% 或 100% |
| 按压反馈 | `await haptics.light()` | light/medium/heavy；requested 表示系统接受请求，不等于物理马达确实振动。设置页可用 `haptics.setEnabled(false)` 关闭 |
| 临时调亮当前页面 | `await screen.setBrightness(0.7)` | 0–1；页面退出时 `await screen.restore()`。SDK 会尝试在离开前台时恢复；如果用户在外部手动调亮，不覆盖新值 |
| 显示期间不熄屏 | `const w = await screen.keepAwake()` | 独立持有；结束时 `if (w.ok) await w.value.release()`。同一 SDK 多个页面不互相释放；后台或被系统撤销后不自动重开 |
| 手电筒 | `await flashlight.on()` / `await flashlight.off()` | 等系统反馈；不可写、被占用、无法确认、未授权不报成功。退后台释放；H5 会申请视频设备，仅作灯控制，不播放或保存帧，不要与其它相机预览同时争用 |
| 查看 USB | `const r = await usb.scan()` | 仅本次系统可见的会话 ID、厂商和产品 ID；不返回序列号；H5 只显示本站已获授权的设备 |
| 连接选中的 USB | `const c = await usb.connect(selected.id)` | 打开真实 USB 会话，退出时 `if (c.ok) await c.value.close()`。不代表设备已匹配专用读写协议；未声明端点收发或跨平台串口 |
| 初次授权 WebUSB | `await usb.request([{vendorId: yourVendorId}])` | 仅从用户点击打开浏览器设备选择器，再将返回的会话 ID 交给 connect；不要硬编码某个用户设备的 ID |
| 查询红外 | `await infrared.isSupported()` | `{send, receive}` 分开报告；外部遥控接收器与手机内置发射器不同 |
| 发射消费级红外 | `await infrared.send({carrierHz, patternUs})` | 明确给出对应家电手册的载频和脉冲，微秒时长交替，总长小于 2 秒；校验真实发射器/载频。系统接受发射不表示家电已经响应 |
| 接收一次红外 | `await infrared.receive({ signal, timeoutMs: 5000 })` | 需接了可报告实际脉冲的外置驱动；未接时明确不支持。不能把相机、热成像或普通手机发射口当通用接收器 |

`flashlight.on` 和 `usb.connect` 的可选 `signal`、`timeoutMs` 控制等待授权/开始操作。某些系统授权面板无法由应用收回；迟到授权不会留下无人持有的 USB 会话或摄像头。调用 off 时如果仍在等授权，返回 false 表示当时没有已确认打开的灯。释放 USB 后需要重连请重新选设备；勿持久保存这些会话 ID。

## 哪些平台实际有实现

| 项目 | Android 独立 App | iOS 独立 App | 微信 | H5 |
| --- | --- | --- | --- | --- |
| 设备信息 | RN；可选 expo-device 机型/版本 | 同左 | wx.getDeviceInfo | 仅报告 web，不猜机型 |
| 电量 | 可选 expo-battery | 同左，模拟器可能无读数 | wx.getBatteryInfo | 安全上下文且实现 Battery Status API 的浏览器；浏览器可能限制或降低精度 |
| 触觉 | 可选 expo-haptics | 同左，系统可因设置或硬件忽略 | wx.vibrateShort | Vibration API；用时长区别强度，不当作 iPhone Taptic Engine |
| 亮度 / 保持亮屏 | 可选 expo-brightness / expo-keep-awake。只改当前 App 亮度，不申请 WRITE_SETTINGS | 同左。iOS 屏幕亮度有系统级可见效果；异常退出时不保证能运行恢复回调 | 微信公开屏幕 API | 无通用亮度接口；保持亮屏使用 Screen Wake Lock |
| 手电筒 | 可选原生模块，Camera2 | 可选原生模块，AVFoundation | 本入口不抢占页面相机组件；未接独立灯 | 需 HTTPS、安全的视频设备和可读回的 torch 设定 |
| USB Host | 可选原生模块，Android UsbManager；需 USB Host/OTG、同一选中设备及系统授权 | 没有通用 USB Host 枚举入口，返回 unsupported | 未接通用 USB Host | 需要 WebUSB、HTTPS 和站点设备授权 |
| 消费级红外 | 可选原生模块，Android ConsumerIrManager；手机须有发射器 | 无内置通用发射入口 | 无通用发射/接收入口 | 无通用红外接口 |
| 接近传感器 | 可选原生模块，Android SensorManager；支持的近/远设备及实际距离的近区判断 | 可选原生模块，UIDevice；部分设备不具备此能力。开启时靠近屏幕可能触发系统暂时熄屏 | 未接 | 支持 Generic Proximity Sensor 的浏览器及对应权限 |
| 外置红外接收 | 可注入显式选定设备的单次接收驱动；本库未自带具体厂商驱动 | 同左 | 未接 | 未接 |

不能把浏览器 API 是否存在、应用已构建、合成驱动结果或系统已接受请求，当成真机物理功能通过。亮度/亮屏接管期间不要同时用其它业务代码写同一系统状态。

## 一键构建可选外设

生成项目后，Android 用 `SINDRE_NATIVE_PERIPHERALS=1 bun run build android`，iOS 用 `SINDRE_NATIVE_PERIPHERALS=1 bun run build ios`；PowerShell 先设 `$env:SINDRE_NATIVE_PERIPHERALS='1'`。构建会自动链接并注册本地 Expo 外设模块。启动不扫描、不亮灯、不采样，不依赖录屏开关；未显式选装的项目不打包此外设模块。选装后普通业务直接调用上表 API。Android 专有的通用 USB Host／红外发射不因此变成 iOS 能力，仍需相应物理设备。

## 自备原生宿主或需要其它 Expo 模块时

1. 在已有 Expo 开发构建里，按所需功能选择安装 `expo-battery`、`expo-haptics`、`expo-brightness`、`expo-keep-awake`、`expo-device`。用 `bunx expo install 包名` 选择匹配宿主 SDK 的版本。不用的项不要导入或安装。
2. 如需原生接近传感器、手电筒、Android USB 或消费级红外，把仓库的 `native/peripherals` 作为本地 Expo 模块加入你的原生应用依赖。示例：`bun add /path/to/SindreMobile/native/peripherals`。只用 H5/微信不用这一步；Expo Go 不含该自定义模块。
3. iOS 手电筒需要在应用中提供 `NSCameraUsageDescription`，描述用途；Android USB 会为选中的设备弹系统授权；答复前不持有 USB 句柄。系统弹窗导致 Activity 暂停时仍可完成授权，应用回到前台后才建立连接；取消或超时不会打开外设。拔下设备或退后台后关闭已建立的连接。原生模块不采集图像、音频或任何标识。加入模块后按标准 Expo 流程重新生成/构建开发安装包。

```ts
// 原生 App 入口，配置一次。按功能删去无需的 import 和字段。
import * as Battery from 'expo-battery'
import * as Haptics from 'expo-haptics'
import * as Brightness from 'expo-brightness'
import * as KeepAwake from 'expo-keep-awake'
import * as Device from 'expo-device'
import { requireOptionalNativeModule } from 'expo'
import { setExpoSensorHost, type ProximityHost } from 'sindremobile/hardware/sensor'
import { setNativeControlHosts } from 'sindremobile/hardware/controls'
import { setNativePeripheralHost, type NativePeripheralHost } from 'sindremobile/hardware/peripherals'

setNativeControlHosts({battery: Battery, haptics: Haptics, brightness: Brightness, keepAwake: KeepAwake, device: Device})
const module = requireOptionalNativeModule<NativePeripheralHost & ProximityHost>('SindreMobilePeripherals')
setNativePeripheralHost(module ?? undefined)
// 同时使用加速度等能力时，把已有的 Expo sensor 模块也放入这次绑定。
if (module) setExpoSensorHost({Proximity: module})
```

外置红外接收器用 `setNativePeripheralHost(module ?? undefined, { capture: signal => yourReceiver.captureOnce(signal) })`。由设备驱动自行实现明确授权、真实测量和取消清理；没有匹配外设就不要注册。UWB、LiDAR、深度相机和具体医疗/串口设备 SDK 仍是路线图考察项，不能用此通用 USB 开连接代替它们的业务实现。

## 验收证据分开记录

开发时用 `node --test tests/device-controls.test.mjs` 从包的公开入口检查微信、H5、Android/iOS 受控适配器：取消/迟到授权、已被占用、重复释放、切后台、恢复亮度和未知电量。TypeScript 主项目与 `qa/native-wireless-tsconfig.json` 可分别检查。原生 Swift/Kotlin、真实用户授权、USB 拔插、与系统手电筒竞争、不同亮度模式、真实红外设备和微信真机必须在集中验收中单独记录；开发用例不能代替这些证据。

依据：[Android USB Host](https://developer.android.com/develop/connectivity/usb/host)、[ConsumerIrManager](https://developer.android.com/reference/android/hardware/ConsumerIrManager)、[Android 接近传感器](https://developer.android.com/develop/sensors-and-location/sensors/sensors_position)、[iOS 距离监测](https://developer.apple.com/documentation/uikit/uidevice/isproximitymonitoringenabled)、[CameraManager](https://developer.android.com/reference/android/hardware/camera2/CameraManager)、[Apple AVCaptureDevice](https://developer.apple.com/documentation/avfoundation/avcapturedevice)、Expo [电量](https://docs.expo.dev/versions/latest/sdk/battery/)、[触觉](https://docs.expo.dev/versions/latest/sdk/haptics/)、[亮度](https://docs.expo.dev/versions/latest/sdk/brightness/)、[亮屏](https://docs.expo.dev/versions/latest/sdk/keep-awake/)。
