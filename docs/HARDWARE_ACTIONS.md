# 三个显式硬件操作：系统蓝牙配对、生物认证、读取 NFC
这些接口只在用户发起操作时访问设备。不安装可选原生插件也能构建；调用未接入的能力返回 `unsupported`，不会拦住其它功能。

## 业务侧调用

```ts
import { bluetooth } from 'sindremobile/hardware/bluetooth'
import { biometric } from 'sindremobile/hardware/biometric'
import { nfc } from 'sindremobile/hardware/nfc'

// 三个独立按钮的回调，不要在页面初始化时调用。
const paired = await bluetooth.pair(selectedDevice.id, { timeoutMs: 90_000 })
const verified = await biometric.verify('查看此设备上的历史记录')
const tag = await nfc.read({ signal: abortController.signal })

if (paired.ok) console.log('所选设备已完成系统配对')
if (verified.ok) openLocalHistory()
if (tag.ok) renderNdef(tag.value) // [{ type: Uint8Array, payload: Uint8Array }, ...]
```

三者返回项目统一的 `Result`：成功时 `value` 分别为 `{ id }`、`true` 和 NDEF 记录数组；失败时读取 `reason`、`message`。取消无需重试，未知状态不能作为成功。

| 操作 | 独立 Android | 独立 iOS | 微信小程序 | H5 |
|---|---|---|---|---|
| 系统蓝牙配对 | 可选宿主发起系统配对，回读同一设备的已绑定状态 | 不提供通用显式系统配对，返回不支持 | Android 可打开系统蓝牙设置，用户完成操作并回到前台后复核同一设备；iOS 不支持 | 未接 |
| 本机生物认证 | 可选 Expo 宿主；要求已录入强生物凭据 | 可选 Expo 宿主；Touch ID / Face ID 由系统选择 | 未接；不将微信 SOTER 当成本地校验 | 未接；WebAuthn 不等价 |
| 读取单个 NDEF 标签 | 可选原生 NFC 宿主；限支持 NDEF 的设备与标签 | 可选 Core NFC 宿主；需配置读取能力 | 有 NFCAdapter 时使用实际扫描结果。iOS 微信 NFC 能力受系统、微信版本及标签技术限制，取不到 NDEF 就返回不可用 | 此批未接 Web NFC |

### 蓝牙：配对不是 GATT 连接
先让用户选目标，再传它的 ID。Android 已配对时直接返回；否则由系统发起配对，完毕后在绑定设备列表里确认同一 ID。本库不传 PIN、不根据 BLE 已连接判断已配对。Android 12 及以上需要 `BLUETOOTH_CONNECT`；缺权限不在后台反复申请。微信 Android 需支持 `openSystemBluetoothSetting`、`isBluetoothDevicePaired` 及前后台回调。仅打开设置、配对了别的设备或等待超时都不算成功。取消等待不会撤销已经弹出的操作系统配对窗口。

### 生物认证：只验证这次本机操作
仅在前台检查硬件、已录入状态并调用系统认证；不读取、记录或传输指纹/面部数据，不接受 PIN 回退，不缓存验证成功。取消、未录入、锁定或应用退到后台不返回成功。本机认证不代替服务端登录、订单授权或支付验证。

### NFC：只读 NDEF
进入页面不自动扫描；每次读取一张标签。仅返回类型与载荷的独立字节副本，不读卡号、不写卡、不自动打开记录里的链接；支持取消、超时、退后台以及读取后释放。没有 NDEF 或宿主未返回它时不会制造空结果。单次最多 256 条记录、载荷合计 1 MiB。原生驱动应由本 SDK 独占：不要让其他页面直接控制同一 NFC 会话。如果宿主无法确认前一会话释放，新的扫描不会抢占它；请退出相关系统会话再试，必要时重启应用。

## 原生应用初始化（按需）
下面是自有原生开发构建的宿主绑定示例。只引入产品实际需要的驱动，不在微信/H5 公共入口导入原生包。

```ts
import BleManager from 'react-native-ble-manager'
import * as LocalAuthentication from 'expo-local-authentication'
import NfcManager, { NfcTech } from 'react-native-nfc-manager'
import { setNativeWirelessHosts } from 'sindremobile/hardware/wireless'
import { setExpoBiometricHost } from 'sindremobile/hardware/biometric'
import { setNativeNfcHost } from 'sindremobile/hardware/nfc'

// 无线宿主只能初始化一次。已有 wifi、bluetooth 或 iosPermissions 时，把 pairing 放到原先同一对象里。
setNativeWirelessHosts({ pairing: BleManager })
setExpoBiometricHost(LocalAuthentication)
setNativeNfcHost(NfcManager, NfcTech.Ndef)
```

按宿主版本配置后重新编译原生应用：BLE 权限与系统蓝牙、Face ID 的 `NSFaceIDUsageDescription`、Android 的 NFC 权限，以及 iOS 的 NFC 读取 capability/entitlement 和 `NFCReaderUsageDescription`。缺失声明不能由 JS 补足。Android BLE 扫描/连接的旧宿主与本次系统配对是两个独立能力，若只需要配对不用安装扫描驱动。微信走公开接口，无需绑定 React Native 插件。

官方依据：[Expo 本地认证](https://docs.expo.dev/versions/v58.0.0/sdk/local-authentication/)、[Android 蓝牙配对驱动](https://innoveit.github.io/react-native-ble-manager/methods/)、[微信系统蓝牙设置](https://developers.weixin.qq.com/miniprogram/dev/api/base/system/wx.openSystemBluetoothSetting.html)、[微信蓝牙配对状态](https://developers.weixin.qq.com/miniprogram/dev/api/device/bluetooth/wx.isBluetoothDevicePaired.html)、[微信 NFC 发现事件](https://developers.weixin.qq.com/miniprogram/dev/api/device/nfc/NFCAdapter.onDiscovered.html)、[原生 NFC 驱动](https://github.com/revtel/react-native-nfc-manager)。

## 验证边界
- 公共入口的驱动契约：`node --test tests/hardware-actions.test.mjs tests/wireless.test.mjs tests/native-wireless.test.mjs`，同一组可用 `bun test`。仅使用合成设备、标签与认证结果，覆盖支持/不支持、拒绝、取消、同一设备复核、资源所有权和迟到回调。
- 构建：`bun run typecheck`、`bun run build weapp`、`bun run build h5`；原生模板已装依赖时运行 `node qa/native-wireless.mjs`，验证 Android/iOS 的实际 Hermes 产物采用正确平台入口。不安装可选硬件插件的标准构建不等于已对某款硬件完成联调。
- **未验真机**：已授权微信 AppID、Android/iOS 物理手机、系统配对/解绑和设置回跳、真实指纹/面容提示、各平台读取同一张 NDEF 标签、真实拒绝/退后台。不得把模拟驱动或构建成功报告成真机验收。

## 传感器：读一次或持续订阅

```ts
import { sensor } from 'sindremobile/hardware/sensor'
const acceleration = await sensor.getAcceleration()
const rotation = await sensor.getGyroscope()
const direction = await sensor.getCompass()
const lux = await sensor.getLight()
const pressure = await sensor.getPressure()
// 原生接近传感器：应用在 setExpoSensorHost 时显式传入 Proximity 驱动，见 DEVICE_CONTROLS.md。
const near = await sensor.getProximity()
const steps = await sensor.getSteps()
const changes = await sensor.subscribe('gyroscope', sample => showRotation(sample))
if (changes.ok) await changes.value.unsubscribe()
```

这是独立操作，不应一次请求全部传感器。读一次在首个有效样本后释放监听；连续订阅在首个样本后返回，可重复取消。多个调用者共用同类传感器，最后一个离开才停采。默认等待首值 5 秒，支持 `{timeoutMs,signal}`；切至后台会结束采样，回到前台须按用户选择重开。硬件或系统接口缺失时统一返回 `unsupported`，不构造假读数。

| 平台 | 当前适配 | 限制 |
|---|---|---|
| 独立 Android / iOS | 加速度、陀螺仪、气压、会话计步用可选 Expo Sensors；指南针用可选 Expo Location | Android 另支持照度；无适配/不具备硬件则不可用。距离/接近可选本仓库原生模块：Android SensorManager、iOS UIDevice；只在前台输出 near 布尔值，iOS 接近屏幕可能触发系统暂时熄屏，指南针只接收有效磁航向，不返回假北向或设备姿态。 |
| 微信 | 实现对应 wx 能力时可读加速度、陀螺仪、指南针 | 只读前台；其它类别不可用。轴值按微信平台原值返回，未作跨端单位换算。 |
| H5 | HTTPS 且浏览器开放相应 Generic Sensor API 时支持加速度、陀螺仪、照度、接近 | 需要前台、浏览器/设备/权限策略允许；不从 UA 推定支持，不用定位轨迹冒充传感器。指南针、气压和计步未接。 |

选用 Expo 时在**原生应用入口**绑定一次所需模块，不访问硬件、不弹权限；普通页面只调用 `sensor`。Android 识别步数、iOS 运动/指南针须按 Expo 要求配置相应的系统说明与权限。上例的输出单位随数据返回：加速度 Expo 为 g、浏览器为 m/s²；角速度 Expo/浏览器为 rad/s；光照 lux、气压 hPa；步数是当前订阅会话，不是全天健康记录。真机、完整权限弹窗及物理读数尚未验收。

```ts
import { Accelerometer, Gyroscope, Barometer, LightSensor, Pedometer } from 'expo-sensors'
import * as Location from 'expo-location'
import { setExpoSensorHost } from 'sindremobile/hardware/sensor'
setExpoSensorHost({ Accelerometer, Gyroscope, Barometer, LightSensor, Pedometer, Location })
```

官方说明：[Expo 加速度](https://docs.expo.dev/versions/latest/sdk/accelerometer/)、[角速度](https://docs.expo.dev/versions/latest/sdk/gyroscope/)、[气压](https://docs.expo.dev/versions/latest/sdk/barometer/)、[光照](https://docs.expo.dev/versions/latest/sdk/light-sensor/)、[计步](https://docs.expo.dev/versions/latest/sdk/pedometer/)、[磁航向](https://docs.expo.dev/versions/latest/sdk/location/)。

触觉反馈、电量、亮度、可见手电筒、USB Host 和红外参见[设备控制与外设](DEVICE_CONTROLS.md)。
