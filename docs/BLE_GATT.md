# BLE 连接后的服务与特征操作

只对**本 SDK 已连接、由用户选择的低功耗外设**操作。发现服务/特征、读取、写入及通知订阅是 GATT 操作，不等于发起系统配对。本分支不访问真实外设，不自动扫描、配对、写入或重试。

```ts
import { bluetooth } from 'sindremobile/hardware/bluetooth'
const services = await bluetooth.getServices(deviceId)
const characteristics = await bluetooth.getCharacteristics({ deviceId, serviceId })
const target = { deviceId, serviceId, characteristicId }
const current = await bluetooth.read(target)
const written = await bluetooth.write({ ...target, value: payload }) // Uint8Array / ArrayBuffer
const notification = await bluetooth.subscribe(target, value => render(value))
if (notification.ok) await notification.value.unsubscribe()
```

- 先从 `getServices`/`getCharacteristics` 选择真实服务和特征。结果仅有 ID、主服务标志、读写/通知属性；不透传厂商响应。设备 ID 精确匹配；短 UUID 与标准长 UUID、大小写可归一匹配。
- `read` 要等宿主确认和该设备/服务/特征对应的二进制事件，缺任一项不会报成功。微信读回调与通知共用一个事件；同特征不要一边订阅一边读。超时/取消的回调没有请求 ID，需重连后才能再对同一特征读或订阅，避免收到迟到的数据。
- `write` 复制并发送提供的字节视图，不发送视图外的数据，不偷偷分包或者重试。`acceptedBytes` 只代表宿主确认了调用；特别是 `writeNoResponse` 不等于外设已收到并应用业务命令。需要可靠送达时使用设备自己的协议；保守单包从 20 字节以内开始，设备与系统差异由真实用例验证。
- `subscribe` 在宿主成功启用后才分发通知；同特征只持有一个订阅。退订先停止本地回调，再关闭设备通知；设备侧失败返回明确原因，可以重试退订。可传 `signal` 取消；掉线后清理对应监听和状态，旧句柄不会关闭新连接。连续设置通知后立刻写入在某些 Android 设备可能报系统错误，本 SDK 不自动重复写入。
- 读写/订阅统一支持 `timeoutMs`（默认 5 秒，最多 30 秒），读、写和订阅可传 `AbortSignal`。取消/超时只结束本 SDK 等待，不承诺设备已撤销已接收的数据。日志不含已选设备 ID、特征值或厂商响应。

| 平台 | 本阶段 |
|---|---|
| 微信小程序 | 官方已建连接的 GATT 接口；假宿主契约与小程序消费构建。仍须测试真实授权设备。 |
| 浏览器 H5 | 当前没有 Web Bluetooth GATT 适配，明确 `unsupported`，无操作/无探针。 |
| 独立 Android/iOS | 通过宿主注册的 `react-native-ble-plx` 连接，支持服务与特征发现、读、写和通知订阅。已连接的设备仍需授权；没有配置桥接时返回 `unsupported`。这不是 Android/iPhone 实物验证。 |

平台依据：[服务发现](https://docs.taro.zone/docs/apis/device/bluetooth-ble/getBLEDeviceServices)、[特征读取](https://docs.taro.zone/docs/apis/device/bluetooth-ble/readBLECharacteristicValue)、[写入](https://docs.taro.zone/en/docs/3.x/apis/device/bluetooth-ble/writeBLECharacteristicValue)，以及项目锁定的 Taro 4.3.3 `bluetooth-ble.d.ts`。本分支正式测试入口 `bun run typecheck`、`bun run test`、`bun test`；`qa/wireless-consumer.mjs --browser` 编译微信并通过真正 H5 交互确认降级。

真机后续：只在授权的 AP/外设及小程序下测试可读、只写、通知/指示、短/长 UUID、真实包长与设备协议确认；同时验取消、超时、掉线重连、退订失败及复接。系统配对是另行授权、独立验收的工作。
