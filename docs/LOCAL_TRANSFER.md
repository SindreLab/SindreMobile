# 局域网文件互传：LocalSend HTTPS 收发与实测边界

这是 [设备互联规划](CONNECT.md) 中的 LocalSend v2.2 HTTP 文件上传子集。库已提供可复用的接收状态机，发送器目前只有受控测试适配器；均不能据此宣布官方客户端或实体手机验收完成。没有改变既有的[发现与配对契约](LAN_PAIRING.md)。当前没有设备扫描、自动接收、外网监听、云中转、跨网互传或本地文件访问。

## 最简调用

默认不发送。微信、H5、Android、iOS 仅导入此模块时都明确不可用：

```ts
import { localTransfer } from 'sindremobile/connect'
localTransfer.getCapabilities() // mode: 'unsupported'
```

受控验收程序才显式提供一个已绑定到所选测试对端的 HTTPS 适配器：

```ts
import { createLocalTransfer } from 'sindremobile/connect'
const transfer = createLocalTransfer({ channel: selectedTestChannel })
const result = await transfer.sendFile({ name, bytes }, { to: selectedId, confirm: showSendConfirmation })
```

- 发送方确认框收到精确对端与文件名、大小。没有默认同意；取消、未选择或选错即不发请求。文件只接收调用方已选的内存字节，必须是安全的文件名，不接受路径。试验上限为单个 1 字节至 2 MiB，不表示未来产品上限。
- [LocalSend v2.2 §4](https://github.com/localsend/protocol/blob/62bd3406ec80d62f2ed46269cdc06c4dcc391083/README.md#4-file-transfer-http-aka-upload-api) 的准备请求只发元信息；接收人看过后**主动同意**才签发本次会话和所选文件的按文件绑定的凭据。准备阶段 HTTP 403 为拒绝，HTTP 204 表示「结束，无需传输」：返回 `{ state: "no_transfer_needed", bytes: 0 }`，不解析会话、不上传，也不宣称文件已送达。空选择、错误回复、超时或跳转也不会启动上传。
- 接收端验证收到数据的长度、SHA-256 和本次许可；发送端只在收到实际完成响应时返回 `test_sent`。所选内容在确认期间不会被业务替换。取消停止本端等待，已知会话会尽力通知对端一次；不能据此保证内容未到达或被撤回。不默认自动重试。
- 传输适配器只能显式绑定已有的可信目标。SDK 不建立信任，不使用设备名、地址、配对请求编号替代认证，也不允许将测试标记当作正式支持。实际应用仍须分别接平台权限、真实的同意界面、可信身份和传输。测试凭据、文件内容和原始网络错误不进入日志。

## 接收对方已经选好的文件

```ts
import { createLocalReceiver } from 'sindremobile/connect'
const result = createLocalReceiver({
  self: { label: '前台终端', port: 53317, fingerprint: myCertificateFingerprint },
  from: { label: '刚核对过的同事', fingerprint: pairedCertificateFingerprint },
  confirm: ({ from, files }) => showReceiverAndSelectFiles(from, files), // true / false 或选中的文件 ID
  onFile: ({ item, bytes, integrity }) => saveAtUserChosenLocation(item.name, bytes, integrity),
})
if (result.ok) onLeaveScreen(() => result.value.close())
```

接收器自身**不监听网络**。将它交给应用已有、已验证对端证书的双向 TLS 宿主：用套接字实际客户端证书的 SHA-256 指纹填入 `peerCertificate`；绝不能从 HTTP 头或请求 JSON 读取。用户界面显示的是已核对的本地联系人名，而不是网络自报名。只处理 `/api/localsend/v2/{info,register,prepare-upload,upload,cancel}`。上传前先用 `prepareUploadBody({ method, path, peerCertificate })` 检查对应文件许可和长度，再读规定字节；元信息宿主应限长（示例 16 KiB）。`handle({ method, path, peerCertificate, body, signal })` 返回应写回的 HTTP 状态和 JSON。接收确认未完成时零文件字节；过期和取消撤销许可。标准 SHA-256 若提供就校验，否则明确标记 `tls_and_size`，不谎称校验过文件摘要。

允许同批选择部分文件、并发上传各自获准的项，每项最多 2 MiB，总计最多 16 MiB。拒收返回 403，全部不需要返回 204；错误摘要返回 422，不能得到成功回执。监听接口、TLS 身份、权限和保存位置属于宿主；默认模板并未启动一个 LocalSend 常驻接收服务。

## 验收与边界

在 Node.js 22.18+、OpenSSL 的受控开发环境运行 `node --test qa/loopback-transfer.mjs`。两个测试端点各用独立临时证书、单独的随机监听端口；固定 127.0.0.1，无其他出站目标和重定向。使用 [Node.js 原生 TLS](https://nodejs.org/docs/latest-v22.x/api/tls.html#tlscreateserveroptions-secureconnectionlistener) 的双向证书校验。证书仅供测试、临时生成并清理，数据完全在内存中合成，没有读或写任何待传文件。测试控制两侧真人点击将接入的明确同意事件，不代表手机权限或可用性已验。

| 场景 | 证据 |
|---|---|
| 同机回环 A→B、B→A | 131,089 与 65,553 字节；两个独立监听、双方明确同意、双向证书认证，逐字节和 SHA-256 一致。 |
| 拒绝、取消、校验不符 | 发送拒绝零请求、接收拒绝只准备零上传；接收方以 204 明确无需传输，成功返回零字节且不创建会话；待确认时取消不会因迟到同意而发送；上传后取消回环夹具不提交；校验失败不提交且不重试。 |
| SDK 新接收器与独立标准 HTTPS 客户端 | 仅回环、双向验证证书；用户 3 选 2，131089 与 65553 字节并发上传，逐字节一致，拒选项不上传；摘要与仅传输完整性区分，重复请求不二次交付。非官方手机应用。 |
| H5 / 微信小程序 | 同一生成项目导入模块并编译；H5 浏览器默认明确降级，不发上传请求。微信设备运行未测。 |
| Android / iOS | 没有验证真机或设备端传输；没有原生默认驱动。 |
| 正式 LocalSend 应用 / 路由器 | 未接触。仅验自有夹具与规范第 4 节的直传子集，不声称完整互操作、断点续传、批传、聊天、发现、防火墙穿越或广域传输。 |

本模块不自动添加互传按钮或进行隐式网络接入。后续真机验收只在已获授权的隔离 Wi‑Fi 用合成文件进行，记录浏览器/微信宿主限制、Android 无 GMS、iOS 本地网络权限和实机双向同意；文件选择可复用项目已有统一文件能力，不在这里另写选择器。

下一道验收门槛：先接正式平台发送/接收适配器与收发双方确认界面，再在同一条获明确授权的隔离 Wi-Fi 上用两台指定测试设备双向传输合成文件，并与正式 LocalSend 应用互操作。记录平台/应用版本、方向、字节数/摘要、拒收及取消结果。不要把回环夹具改成监听全部网卡来代替这一步。
