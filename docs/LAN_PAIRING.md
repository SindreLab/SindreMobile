# 局域网发现与显式配对：P0 契约

这是[设备互联规划](CONNECT.md)的发现与配对部分。初始化不会启动网络、读取文件、广播、扫网段、接收陌生连接或登录云服务。Expo 原生模板和具备系统接口的 Android 微信，可由用户点击后浏览本应用的固定服务类型；发现不是已配对，其他端不伪造结果。

```ts
import { createNearby, nearby } from 'sindremobile/connect'
const capabilities = nearby.getCapabilities() // 只读；discover 和 pair 分别报告。
const result = await nearby.scan() // 放在「查找附近设备」点击事件里。
if (result.ok) showCandidates(result.value.peers) // 空数组：本次没发现，不等于平台不支持。
else showMessage(result.message)
const lan = createNearby({ driver: yourPlatformDriver, platform: 'android' })
const found = await lan.scan()
const paired = await lan.pair(selectedPeer.id, { confirm: showDeviceConfirmation })
const manual = await lan.pairAddress(addressEnteredByUser, { confirm: showDeviceConfirmation })
lan.clear() // 离开当前流程时取消等待、丢弃短期发现结果。
```

`showDeviceConfirmation` 接收冻结的目标与取消信号。应用需按用户真实点击返回 `true`，取消或关闭返回 `false`；没有默认自动同意。
微信默认浏览 `_sindremobile._tcp.` 2 秒，最多返回 32 个服务实例。可用 `nearby.scan({ windowMs: 3000, timeoutMs: 6000 })` 调整，前者是采集窗口，后者包含系统启动时间；离开页面调用 `nearby.clear()`。只返回显示名称和本轮临时编号，均不是对端身份凭据，不返回或自动拨号到 IP。没有匹配服务返回空数组；平台不支持、权限被拒或宿主正在为别的页面浏览时返回不同原因。

`scan()` 只把固定服务类型、结果上限和取消信号交给适配器，不枚举其他主机。名称只是未经验证的显示线索；相互矛盾的相同 ID 不自动挑一个设备。设备查找结果默认有效 30 秒，需要重新发现时不偷偷重扫。

## 接入边界

1. 手填地址只接受一条规范的 RFC1918 IPv4＋显式端口。不接受链接、域名、回环、链路本地、外网或地址范围，不跟随跳转，不自动尝试其他设备。不支持 IPv6 是本批边界，不代表平台不能处理 IPv6。
2. 应用适配器对所选服务/端点建立受认证通道，检查对端身份与本次请求新鲜度，并让对端主动同意。核心要求回复与本地请求编号和选中目标匹配、逐项确认身份/通道/对端同意；它不自行建立通道、不把显示名称、IP 或本地请求编号当认证。真实适配器必须使用成熟通道和自己的可信认证验证；不要把这个 DTO 当作安全协议。
3. 内存适配器必须标记 `mode: 'simulation'`；`scan()` 回传来源，配对只标记 `state: 'simulated'`。可信生产适配器必须独立验收，不能把模拟标识、默认 H5 模式或通过构建翻成真机结论。
4. 支持显式取消以及超时；迟到发现/答复不采纳。适配器也要遵守 `AbortSignal` 并释放自己的监听/通道。取消只停止当前等待，不代表撤销设备上的既有状态。这里不保存设备信任或自动重连；日志不包含发现 ID、手填地址、原始响应或密钥。

| 平台 | 默认行为 | 后续可选适配 |
|---|---|---|
| H5 | 明确不可发现/配对，无扫描或上传 | 浏览器不被视为通用 mDNS 驱动；如提供明确可信同网服务，单独验证权限、可达性与安全边界 |
| Android 微信小程序 | `wx.startLocalServiceDiscovery` 等监听/注销 API 齐全才报告可发现；不提供默认配对 | 系统 mDNS 回调已接，有界浏览/取消/撤销监听；尚未在实际小程序和两台手机上验证 |
| iOS 微信 / 开发者工具 | 不公布 mDNS 发现、配对 | 不用模拟器代替 iOS 设备结果 |
| 原生 Android / iOS | Expo 模板内置固定类型查找和前台限时公布；未链接原生模块时返回不支持 | Android NSD / iOS Bonjour；系统授权、同一断网 Wi-Fi 双机和真机切后台撤销待验收；不使用 GMS |

微信端只浏览不发布。原生公布不会建立配对、传文件或启动 TCP 监听。微信使用系统 mDNS 浏览接口，但尚无两机发现证据；没有实现默认可信配对、LocalSend 客户端互通、自动将发现项转成聊天或剪贴板传输、跨网互连或后台恢复。后续互操作须在独立受控环境测试，不对用户或第三方网络公开设备信息。

验收：Node/Bun 内存适配器覆盖超时、旧回复、显式同意/拒绝、对端同意及认证、地址边界；真实生成项目编译微信/H5。H5 浏览器只操作一个 127.0.0.1 上的临时测试页面；点按验证默认降级、模拟发现、取消零配对、确认一次模拟回调，页面动作零请求。

官方参考：[Taro mDNS 接口](https://docs.taro.zone/docs/apis/network/mdns/startLocalServiceDiscovery)、[Android DNS-SD/NSD](https://developer.android.com/develop/connectivity/wifi/use-nsd)、[Apple 本地网络隐私](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)、[LocalSend 公开协议](https://github.com/localsend/protocol/blob/main/README.md)。微信接入使用官方接口，其余仅为参考，不声明跨端真机互通。

可单独查看后续[文件互传双端回环验收](LOCAL_TRANSFER.md)；发现与配对本身仍不会传送文件。另见[显式当面单聊/会话文件](NEARBY_CHAT.md)，使用独立可信渠道交换会话信息。

微信发现的独立合同验收：运行 `node --test tests/nearby-wechat.test.mjs`，走包的实际入口，受控事件验证重复、离开、取样上限、权限拒绝、不误停其他页面、取消及宿主没有 DOM AbortController。合同测试和编译不等于真机验收：仍需 Android 微信在有本服务的两机局域网测试发现、网络隔离、无权限与前后台切换。

## 原生：让附近的人发现我

在用户点「允许附近设备发现」后，把**业务已经监听**的端口传给 SDK。只公布 `_sindremobile._tcp` 服务；不自动读取设备名，也不把文件、身份或患者资料放进 DNS-SD。H5 / 微信不会静默改用网络中继。

```ts
const visible = await nearby.advertise(listeningPort, { label: '工作台', durationMs: 60_000 })
if (visible.ok) {
  showDeviceName(visible.value.label) // 同名时以系统实际分配的名字为准
  onLeavePage(() => visible.value.stop())
} else showMessage(visible.message)
```

默认 60 秒，或退到后台、调用 `nearby.clear()`、取消 `signal` 时撤销。收到系统撤销回执前不报告已撤销；`visible.value.closed` 可观察结果；系统撤销失败时保留同一实例，用该句柄的 `stop()` 重试。不读写任何用户文件，端口须与应用当前的受控监听器一致。系统调度和 DNS 缓存可能让其他设备短暂看到过期名称，发现不等于在线或对端同意。

Expo 模板只在原生宿主依赖 [react-native-zeroconf](https://github.com/balthazar/react-native-zeroconf) 0.17.7；不用公共云或 GMS，不在 H5/微信引入该依赖。需重新构建原生应用，Expo Go 未附带这项原生模块。iOS 声明单一 Bonjour 服务和本地网络用途，Android 17+ 使用系统的本地网络权限。自建 React Native 宿主可参照 [Expo 入口](../templates/expo/index.js) 使用 `configureNativeNearby` 一次，无需在业务页注册驱动。

本轮仅增加 SDK 和模板接入、类型检查及受控驱动回归；没有官方 LocalSend 客户端互操作或实体机验收，不能据此标记三端实测通过。
