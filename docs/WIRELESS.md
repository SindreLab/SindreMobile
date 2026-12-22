# 无线能力与授权：P0 切片

这批只接可证明的微信宿主接口。Node/Bun 假宿主用于验契约，真正微信/H5 构建用于验应用消费；都不是手机测试。不会在程序启动、读取网络状态或切回前台时自动扫描、连网或弹授权。

## 指定 Wi-Fi

```ts
import { wifi } from 'sindremobile/hardware/wifi'
const current = await wifi.getConnected()
const matches = await wifi.isConnected('办公室')
const joined = await wifi.connect('办公室', suppliedPassword) // 用户点击后；开放网络传空字符串。
const settings = await wifi.openSettings() // 当前返回不可用与手动入口，不误打开其他设置。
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

## 兼容矩阵及验收

| 能力 | 微信小程序 | 浏览器 H5 | 独立 Android / iOS |
|---|---|---|---|
| 指定 Wi-Fi | 官方读/连接口，受系统、位置服务及授权限制；通用设置直达未接 | 明确不可用；设备设置里手动处理 | 未接原生适配 |
| BLE | 官方发现、连接、断开接口；系统蓝牙关闭、权限拒绝、已有扫描等分别处理 | 明确不可用；未接 Web Bluetooth | 未接原生适配 |
| 授权 | 小程序白名单选择性请求；系统设置只在有可复检的前后台接口时启动 | 此批不接浏览器权限弹窗 | 未接原生适配 |

验证入口：`bun run typecheck`、`bun run test`、`bun test`；从 `qa` 运行 `node wireless-consumer.mjs --browser`，使用已有 Playwright Chromium。消费者测试只创建临时项目：微信仅编译，不触发无线动作；H5 实际点击并检查 `unsupported`、零请求、无页面异常。模拟只使用虚构 SSID、设备、权限回调，不访问测试机真实 Wi-Fi/蓝牙。

真机未验：授权过的微信 Android/iOS、系统及宿主版本、同名网络及拒绝/取消、带/不带位置限制、单一测试 BLE 外设、回前台、主动关闭开关、超时/迟到结果和长时间资源稳定性。需单独验安卓/iOS 原生适配；H5 不予冒充。

相关独立后续：① 小程序真实相机/无线验收与兼容矩阵；② Android/iOS 宿主对同一授权与 Result 的接入；③ BLE 服务发现、读写、订阅和系统配对分别验收；④ Wi-Fi 真实连接确认、设置引导和还原路径；⑤ LAN 文件/聊天、上传下载、录音/通知可分线复用相同授权约定，不互相阻塞。

官方依据：[Wi-Fi 查询](https://docs.taro.zone/docs/apis/device/wifi/getConnectedWifi)、[连接](https://docs.taro.zone/docs/apis/device/wifi/connectWifi)、[错误码](https://docs.taro.zone/docs/apis/General)、[BLE 搜索](https://docs.taro.zone/docs/apis/device/bluetooth/startBluetoothDevicesDiscovery)、[BLE 连接](https://docs.taro.zone/docs/apis/device/bluetooth-ble/createBLEConnection)、[系统配对限制](https://docs.taro.zone/docs/apis/device/bluetooth/makeBluetoothPair)、[微信系统授权状态](https://docs.taro.zone/docs/apis/base/system/getAppAuthorizeSetting)、[显式设置入口](https://docs.taro.zone/docs/apis/open-api/settings/openSetting)。
