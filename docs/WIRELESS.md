# 无线能力与授权：P0 切片

微信使用小程序 API；独立 Android / iOS 使用可选原生宿主。Node/Bun 假宿主用于验契约，真正微信/H5 构建用于验应用消费；都不是手机测试。不会在程序启动、读取网络状态或切回前台时自动扫描、连网或弹授权。

## 指定 Wi-Fi

```ts
import { wifi } from 'sindremobile/hardware/wifi'
const current = await wifi.getConnected()
const matches = await wifi.isConnected('办公室')
const joined = await wifi.connect('办公室', suppliedPassword) // 用户点击后；开放网络传空字符串。
const settings = await wifi.openSettings() // Android 可打开系统 Wi-Fi 设置，不能把打开设置当连接成功。
```

- `getConnected` 只回传 `ssid`；只有开关明确关闭或宿主明确报 Wi-Fi 未开启时才成功返回 `null`。无 SSID、平台缺能力、权限拒绝、等待超时均有明确结果，`isConnected` 不把不能读当成 `false`。名称区分大小写。不记录密码、SSID、BSSID 或底层响应。
- `connect` 只处理调用者选择的名称，不重复提交，不开启 Wi-Fi 开关。`connectWifi` 回调后再读一次，同名才确认。目标网络尚未核实、系统阻止、密码错误、用户拒绝都不报成功。调用超时只表示没收到结果，不保证操作系统已取消；应由用户复检，不在后台重试。它不等于验证外网可达性，也不对区分同名接入点作保证。
- 只有宿主返回官方未初始化错误时才启动并释放本 SDK 创建的 Wi-Fi 模块；`stopWifi` 结束小程序模块，不关闭设备 Wi-Fi 开关。不要同时用另一套库控制同一个全局模块。

## 蓝牙低功耗

```ts
import { bluetooth } from 'sindremobile/hardware/bluetooth'
const result = await bluetooth.scan()
const connected = await bluetooth.connect(chosenDevice.id)
await bluetooth.disconnect(chosenDevice.id)
```

- 由用户点击开始。搜索默认 4 秒；可选 `services` 过滤、`durationMs`（最多 15 秒）及 `signal` 取消。只返回本轮事件的 `{ id, name?, rssi? }`，去重、不输出广告广播原始数据。监听与本次扫描在正常、取消和报错路径释放，不打断别处已开始的扫描。
- `connect` 只连接显式选择的低功耗设备，支持本地取消等待与失败清理；`disconnect` 只关闭 SDK 自己成功建立的连接。连接和蓝牙系统配对不等同。需要权限或配对时遵守宿主系统提示，本阶段不调用 Android 专用 PIN 配对，也不模拟配对成功。连接后的服务/特征操作见 [BLE GATT](BLE_GATT.md)。

- 需要操作系统配对时，单独调用 [`bluetooth.pair(chosenDevice.id)`](HARDWARE_ACTIONS.md)。Android 可选原生驱动，微信 Android 通过设置并复查；iOS 与 H5 不伪造通用系统配对。

## 授权

```ts
import { permission } from 'sindremobile/system/permission'
const state = await permission.getStatus('camera') // 只查；也可检查 microphone/location/bluetooth。
const requested = await permission.ensure('camera') // 用户点击后；request 也是显式入口。
const rechecked = await permission.openSettings('camera')
const deviceSetting = await permission.openSettings('bluetooth') // 系统设置需返回后复查。
```

- `{ state, source, next }` 区分 `granted / denied / not_requested / unknown` 及小程序与微信系统授权。`granted` 只代表该来源当前报告的许可，不保证硬件、宿主隐私规则与当次操作都可用。蓝牙系统授权字段官方仅在 iOS 提供；未获得值返回 `unknown`。Wi-Fi 没有通用独立授权 scope，不自动请求位置。
- 已拒绝时不重复弹窗、不开设置；开发者可以放可选的「去设置」入口由用户触发。系统拒绝可对其他权限传 `{ system: true }`。系统授权页只启动跳转时不报已授权；观察到实际 `hide → show` 后重新读取，未取得返回事件给复检提示。小程序设置页返回后也读一遍实际授权。SDK 不授予权限、不开开关，不绕过微信隐私申报。

批量权限接口 `permission.requestAll(['camera','microphone'])`、用户主动确认设置及返回复检详见 [PERMISSIONS_AUTOMATION.md](PERMISSIONS_AUTOMATION.md)。

## 兼容矩阵及验收

| 能力 | 微信小程序 | 浏览器 H5 | 独立 Android / iOS |
|---|---|---|---|
| 指定 Wi-Fi | 官方读/连接口，受系统、位置服务及授权限制；通用设置直达未接 | 明确不可用；设备设置里手动处理 | 可选读取、精确比较；iOS 支持仅一次系统连接，Android 可打开系统 Wi-Fi 设置 |
| BLE | 官方发现、连接、断开接口；系统蓝牙关闭、权限拒绝、已有扫描等分别处理 | 明确不可用；未接 Web Bluetooth | 可选前台 BLE 发现、连接、断开；同一已选原生连接可通过 PLX 发现服务/特征、读写及订阅，真机待验 |
| 授权 | 小程序白名单选择性请求；系统设置只在有可复检的前后台接口时启动 | 此批不接浏览器权限弹窗 | Android 系统权限；iOS 可选权限处理器；设置返回后复核 |

验证入口：`bun run typecheck`、`bun run test`、`bun test`；从 `qa` 运行 `node wireless-consumer.mjs --browser`，使用已有 Playwright Chromium。消费者测试只创建临时项目：微信仅编译，不触发无线动作；H5 实际点击并检查 `unsupported`、零请求、无页面异常。模拟只使用虚构 SSID、设备、权限回调，不访问测试机真实 Wi-Fi/蓝牙。

真机未验：授权过的微信 Android/iOS、系统及宿主版本、同名网络及拒绝/取消、带/不带位置限制、单一测试 BLE 外设、回前台、主动关闭开关、超时/迟到结果和长时间资源稳定性。需单独验安卓/iOS 原生适配；H5 不予冒充。

相关独立后续：授权与 GATT 真机测试、Android 应用级直连及实际连接释放。BLE 连接与操作系统配对不是同一项能力。

官方依据：[Wi-Fi 查询](https://docs.taro.zone/docs/apis/device/wifi/getConnectedWifi)、[连接](https://docs.taro.zone/docs/apis/device/wifi/connectWifi)、[错误码](https://docs.taro.zone/docs/apis/General)、[BLE 搜索](https://docs.taro.zone/docs/apis/device/bluetooth/startBluetoothDevicesDiscovery)、[BLE 连接](https://docs.taro.zone/docs/apis/device/bluetooth-ble/createBLEConnection)、[系统配对限制](https://docs.taro.zone/docs/apis/device/bluetooth/makeBluetoothPair)、[微信系统授权状态](https://docs.taro.zone/docs/apis/base/system/getAppAuthorizeSetting)、[显式设置入口](https://docs.taro.zone/docs/apis/open-api/settings/openSetting)。

## Android / iOS 接入

普通业务继续用上面的 `wifi`、`bluetooth`、`permission`。Android 的授权及 Wi-Fi 设置页不需要第三方包。要读 SSID、连接 BLE 或使用 iOS 权限，请在**原生应用**安装相应插件、配置后重新构建（不是 Expo Go），再在入口绑定一次。没有绑定的能力返回 `unsupported`；不需要为 H5 / 微信安装这些包。

```ts
// 仅放在原生宿主的启动文件；不在跨端组件中导入原生插件。
import WifiManager from 'react-native-wifi-reborn'
import { BleManager } from 'react-native-ble-plx'
import { check, request } from 'react-native-permissions'
import { setNativeWirelessHosts } from 'sindremobile/hardware/wireless'

setNativeWirelessHosts({
  wifi: WifiManager, bluetooth: () => new BleManager(), iosPermissions: { check, request },
})
```

只绑定需要的字段。注册时 SDK 不创建 BLE 管理器、不读网络、不弹权限。管理器需专供本 SDK；`react-native-ble-plx` 只有一份原生扫描，**同一个 App 不要同时由别处启动扫描或管理同一外设**。始终在用户点击时申请所需权限；只检查（`getStatus`）不会打开系统提示。

- **指定 Wi-Fi**：读取以系统精确位置授权为前提；没有 SSID / 拒绝授权 / 读取超时均不当成“不在此网络”。iOS 还需 Access Wi-Fi Information，调用 `connect` 另需 Hotspot Configuration，使用精确 SSID、`joinOnce=true` 并复读 SSID，不请求后台权限。Android 此批不重绑应用默认网络、不保存密码：点 `wifi.openSettings()` 自行选网，返回后 `wifi.isConnected(ssid)`。该平台的 `wifi.connect` 返回 `unsupported`，不会擅自跳设置。iOS 不支持公共 Wi-Fi 设置深链。
- **BLE**：Android 12+ 需按用途声明并显式请求 `BLUETOOTH_SCAN / BLUETOOTH_CONNECT`；更旧版本按 Android 要求配置旧版蓝牙清单及定位权限。iOS 配置 `NSBluetoothAlwaysUsageDescription` 和 Bluetooth 权限处理器。调用 `permission.ensure('bluetooth')` 后再限时搜索；已在后台不会开始搜索，收到离开前台事件会主动停止当前发现。强杀进程未实机验证。必须由用户选中再连接。取消、断连按连接归属清理，不访问生产外设、不操作系统配对。
- **授权**：相机、麦克风、定位、蓝牙皆按需配置各自权限（iOS 需 usage description 与处理器，Android 需 manifest）。本模块的 Android 定位表示**精确**位置；Android 12+ 一次请求粗略和精确权限。平台只反馈未获授权时不假称“从未问过”。本次会话中已拒绝不会自动重复询问；设置页观察到实际离开并返回后重新查询，打开设置本身不是授权成功。
- **验证层次**：`node --test tests/native-wireless.test.mjs` 用合成 OS / 驱动从真实 package 子入口测；已安装模板 Expo 依赖后运行 `tsc --noEmit -p qa/native-wireless-tsconfig.json` 及 `node qa/native-wireless.mjs` 验 Android / iOS Hermes。它们不验证物理无线电、路由器、系统授权 UI 或设备配对。没有物理验收前，请勿把这些标作真机已通过。

原生依据：[PermissionsAndroid](https://reactnative.dev/docs/permissionsandroid)、[设置入口](https://reactnative.dev/docs/linking)、[iOS 授权处理器](https://github.com/zoontek/react-native-permissions)、[Wi-Fi 宿主](https://github.com/JuanSeBestia/react-native-wifi-reborn)、[BLE 宿主](https://github.com/dotintent/react-native-ble-plx)。

### 原生 GATT 业务入口

先由用户选择并用本应用连接一台 BLE 外设，再操作该连接，不接受设备 ID 来接管外部连接。首次调用自动发现服务及特征。以下 UUID 是电池服务的**只读**示例，写入时请改用自己外设协议明确允许写入的特征。

```ts
const services = await bluetooth.getServices(deviceId)
const service = { deviceId, serviceId: '180f' }
const characteristics = await bluetooth.getCharacteristics(service)
const battery = { ...service, characteristicId: '2a19' }
const result = await bluetooth.read(battery)
const watch = await bluetooth.subscribe(battery, value => render(new Uint8Array(value)))
if (watch.ok) await watch.value.unsubscribe()
// 自有设备明确支持写入的特征；不自动重试或拆分命令。
const sent = await bluetooth.write({ deviceId, serviceId: ownService, characteristicId: writableCharacteristic, value: bytes })
```

同一连接上一次读写没有真正结束前会返回不可用，避免取消后把迟到的结果当作下一次的结果。断开连接自动移除通知监听。返回 `acceptedBytes` 指原生调用接受的字节数，不是设备端业务执行回执；单次最多 512 字节，外设仍可能因 MTU/协议拒绝。H5 不提供此入口的浏览器实现。上述开发验证使用合成外设，不能代替物理读写/断连测试。
