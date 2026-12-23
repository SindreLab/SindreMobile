# 局域网发现与显式配对：P0 契约

这是 [设备互联规划](https://github.com/SindreYang/SindreMobile/blob/main/docs/CONNECT.md) 的发现与配对切片，不是 LocalSend 或可对外发布的局域网驱动。 默认不启动网络、读取文件、广播、扫网段、接收陌生连接或登录云服务。只有应用明确注入适配器，用户主动发起操作才会执行。

```ts
import { createNearby, nearby } from 'sindremobile/connect'
const capabilities = nearby.getCapabilities() // 只读配置；默认明确 unsupported。
const lan = createNearby({ driver: yourPlatformDriver, platform: 'android' })
const found = await lan.scan()
const paired = await lan.pair(selectedPeer.id, { confirm: showDeviceConfirmation })
const manual = await lan.pairAddress(addressEnteredByUser, { confirm: showDeviceConfirmation })
lan.clear() // 离开当前流程时取消等待、丢弃短期发现结果。
```

`showDeviceConfirmation` 接收冻结的目标与取消信号。应用需按用户真实点击返回 `true`，取消或关闭返回 `false`；没有默认自动同意。`scan()` 只把固定服务类型、结果上限和取消信号交给适配器，不枚举其他主机。名称只是未经验证的显示线索；相互矛盾的相同 ID 不自动挑一个设备。设备查找结果默认有效 30 秒，需要重新发现时不偷偷重扫。

## 接入边界

1. 手填地址只接受一条规范的 RFC1918 IPv4＋显式端口。不接受链接、域名、回环、链路本地、外网或地址范围，不跟随跳转，不自动尝试其他设备。不支持 IPv6 是本批边界，不代表平台不能处理 IPv6。
2. 应用适配器对所选服务/端点建立受认证通道，检查对端身份与本次请求新鲜度，并让对端主动同意。核心要求回复与本地请求编号和选中目标匹配、逐项确认身份/通道/对端同意；它不自行建立通道、不把显示名称、IP 或本地请求编号当认证。真实适配器必须使用成熟通道和自己的可信认证验证；不要把这个 DTO 当作安全协议。
3. 内存适配器必须标记 `mode: 'simulation'`；`scan()` 回传来源，配对只标记 `state: 'simulated'`。可信生产适配器必须独立验收，不能把模拟标识、默认 H5 模式或通过构建翻成真机结论。
4. 支持显式取消以及超时；迟到发现/答复不采纳。适配器也要遵守 `AbortSignal` 并释放自己的监听/通道。取消只停止当前等待，不代表撤销设备上的既有状态。这里不保存设备信任或自动重连；日志不包含发现 ID、手填地址、原始响应或密钥。

| 平台 | 默认行为 | 后续可选适配 |
|---|---|---|
| H5 | 明确不可发现/配对，无扫描或上传 | 浏览器不被视为通用 mDNS 驱动；如提供明确可信同网服务，单独验证权限、可达性与安全边界 |
| 微信小程序 | 默认无适配器，接口可编译并降级 | 可评估官方 mDNS/本地访问；开发者工具、宿主限制、授权、前后台与真机需单列 |
| 原生 Android / iOS | 默认无适配器；应用可显式声明平台 | Android NSD / iOS Bonjour 与本地网络授权单独验证，不默认依赖 GMS、境外中继或公开设备资料 |

没有实现服务广播、真实 mDNS/UDP、LocalSend 互通、消息/聊天、文件或剪贴板传输、凭据存储、跨网互连或后台恢复。没有真实访问局域网、外设或文件。后续互操作须在独立受控环境测试，不对用户或第三方网络公开设备信息。

验收：Node/Bun 内存适配器覆盖超时、旧回复、显式同意/拒绝、对端同意及认证、地址边界；真实生成项目编译微信/H5。H5 浏览器只操作一个 127.0.0.1 上的临时测试页面；点按验证默认降级、模拟发现、取消零配对、确认一次模拟回调，页面动作零请求。

官方参考：[Taro mDNS 接口](https://docs.taro.zone/docs/apis/network/mdns/startLocalServiceDiscovery)、[Android DNS-SD/NSD](https://developer.android.com/develop/connectivity/wifi/use-nsd)、[Apple 本地网络隐私](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)、[LocalSend 公开协议](https://github.com/localsend/protocol/blob/main/README.md)。仅作为后续适配参考，不声明本批互通。

可单独查看后续[文件互传双端回环验收](LOCAL_TRANSFER.md)；发现与配对本身仍不会传送文件。
