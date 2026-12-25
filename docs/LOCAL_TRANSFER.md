# 局域网文件互传：LocalSend HTTPS 收发与实测边界

这是 [设备互联规划](CONNECT.md) 中的 LocalSend v2.2 HTTP 文件上传子集。库提供通用接收器、Android / iOS 前台收发宿主及隔离的 Node HTTPS 宿主，支持受认证的文件流式收发；普通移动/H5 入口不加载 Node 库；均不能据此宣布官方客户端或实体手机验收完成。没有改变既有的[发现与配对契约](LAN_PAIRING.md)。没有通过扫描建立信任、自动接收或静默云中转。可选宿主只打开业务明确选中的源或应用私有临时文件，不枚举用户目录。

## 最简调用

仅导入模块不会发送。`localTransfer` 是低层受控发送接口，不代表当前设备的全部收件能力：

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

允许同批选择部分文件、并发上传各自获准的项。内存入口每项最多 2 MiB，总计 16 MiB；显式配置 stream 后走单独的流式入口，见下节。拒收返回 403，全部不需要返回 204；错误摘要返回 422，不能得到成功回执。监听接口、TLS 身份、权限和保存位置属于宿主；默认模板并未启动一个 LocalSend 常驻接收服务。

## Android / iOS：前台收件，不依赖 Node 或 GMS

```ts
import {nearby} from 'sindremobile/connect'
const mine = await nearby.getLocalDeviceIdentity() // 用户点“我的设备凭证”后，显示公钥证书及完整指纹
const opened = await nearby.receive({label: '工作手机', peer: verifiedContact,
  signal: screen.signal, confirmListen: showNetworkVisibility, confirm: showIncomingFiles,
  onStored: ({item, uri}) => showReceivedFile(item.name, uri)})
if (opened.ok) showAddressAndStopButton(opened.value.address, opened.value.port, opened.value.stop)
```

每台 Android 的私钥由 AndroidKeyStore 生成，不出设备。`verifiedContact` 包含通过可信渠道获取并核对的对方 `{label,certificate,fingerprint}`，只传公钥证书，不能用从广播里看到的名字代替核对。选择本机接口并确认开启后，才申请 [Android 17 局域网权限](https://developer.android.com/privacy-and-security/local-network-permission) 和开启双向认证 TLS。未传地址时只选当前活动 Wi-Fi / 有线网络的一个明确私网接口，用户看到并同意后才监听。没有唯一地址时不猜、不扫描；可显式传入该接口 IP 或回环地址。切换网络即撤销。每件文件由用户确认；Java 宿主直接写入应用私有缓存并计算 SHA-256，JS 不接收文件内容，通过共享状态机验证后只获得文件 URI、元信息和完整性类别。退出页、退后台或到期即关闭。需要重新构建自有 Expo App，Expo Go 没有此模块。微信、H5 的本接口明确返回不支持，不会替换成明文服务或自动云中转。

HTTP 头解析复用 [NanoHTTPD 2.3.1](https://github.com/NanoHttpd/nanohttpd/tree/nanohttpd-project-2.3.1)，TLS 和证书校验使用系统 JSSE；只接受固定长度上传。执行`SINDRE_NANOHTTPD_SOURCE=/本机/官方2.3.1/NanoHTTPD.java node qa/android-local-receive.mjs` 可用 Java 21、Node 22.18+、OpenSSL 重现以下 JVM 结果（校验上游源码版本，不自动下载）。

### iOS 的实现和验收条件

同一个 `nearby.receive` 与 `nearby.getLocalDeviceIdentity`。默认 Expo 模板自动链接 Apple 模块：用 Network.framework 的 NWListener 绑定用户同意的本机私网接口，通过系统 Security 做双向 TLS 与所选证书匹配，CFNetwork 解析标准 HTTP，按 64 KiB 写应用私有临时文件；双方确认、核验和回执继续走同一份 TypeScript 状态机。设备密钥由 Keychain 保管，支持 Secure Enclave 的设备由安全隔区签名；只公开证书，绝不打包或共享固定身份。证书签发采用 Apple [Swift Certificates 1.23.1](https://github.com/apple/swift-certificates/tree/1.23.1)，不自写证书算法。离开前台、换网、超时或取消会停止收件并清理未完成文件。

按 Apple [TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)，单纯监听/接受入站 TCP 本身不会触发本地网络授权，不能把“没有弹窗”作为已同意的证据。Bonjour 浏览/发现另按系统提示及 Info.plist 声明处理；设置证书并不安装系统信任根。参考 [在本地网络使用 TLS](https://developer.apple.com/documentation/Network/creating-an-identity-for-local-network-tls)。

在装有 Xcode 26.6（Swift 6.2 及以上）、Node 22.18+ 和 OpenSSL 3 的 macOS 上运行 `node qa/android-local-receive.mjs apple`：仅使用临时软件证书与回环地址，实际编译本模块的 Apple 网络、证书和 HTTP 代码；需要可获取或已缓存官方 SwiftPM 依赖。此命令不安装钥匙串证书，也不代替 iPhone Secure Enclave/系统权限验证。当前开发机只完成源码/Expo 自动链接核对，未取得 macOS 编译或实机结果。请在最终合包阶段按顺序做 macOS 回环、Expo 模拟器构建和真实双机验收。

## 可选的真实 HTTPS 宿主与大文件
具备 Node.js 22.18+ HTTPS 和私有文件缓存的宿主可使用专用入口；原生 Hermes、浏览器、微信不能导入此入口。不需要常驻中继，不绑定所有网卡，证书须由应用为每个设备**独立签发/保存并在可信渠道核对**，勿将测试证书、私钥或固定密码放进 App 包内。

```js
import { createLocalReceiver } from 'sindremobile/connect'
import { startLocalHttpsReceiver, sendLocalHttpsFile } from 'sindremobile/connect/https-host'
const stopped = new AbortController()
const server = await startLocalHttpsReceiver({ createReceiver: createLocalReceiver,
  identity: myDevice, peer: chosenDevice, address: selectedLocalIP, cacheDirectory: privateCache,
  confirmListen: showServiceVisibility, confirm: chooseIncomingFiles, onStored: showReceivedFile, signal: stopped.signal })
// 对端从用户选择的文件生成 { name, size, sha256?, open: signal => AsyncIterable<Uint8Array> }
await sendLocalHttpsFile({ identity: myDevice, peer: { ...chosenDevice, address: selectedPeerIP, port: remotePort },
  file: selectedFile, confirm: showRecipientAndFile, signal: stopped.signal })
// 页面退出或退到后台：
stopped.abort()
```

本机及对方的 `cert` 为 PEM 公共证书；只有自己的 `identity.key` 是私钥，切勿传给联系人。默认监听仅回环；开放私网前要选择本机接口并由用户确认，窗口到期自动停止。保留完整的 TLS 验证及精确的对端证书匹配，不接受自报身份或跳转。发送方打开文件流前必须通过两端确认，服务返回 204 时不打开源、零上传。接收暂存只在文件许可后创建、使用随机文件名和私有权限；逐块按背压写入，截断/过量/取消/错误摘要不发布并删除暂存。提供 SHA-256 时必须匹配；未提供时明确标注 `tls_and_size`。实际业务选择长期存储的位置和生命周期。默认每件 512 MiB、每批 1 GiB，均可显式配置；本次实测尺寸不是宣称实机达到该上限。

**SindreLink 是可选的现有网络，不是局域网中断时的自动备线路。** 发送 / 监听可显式提供 `sindreLink:{peer, getManagedRoute}`；此业务适配器须从已有受管隧道获知 `{up,peer,localAddress,peerAddress}`，SDK 只选择匹配的本机虚拟接口和目标 IP，文件仍走以上设备证书校验。不能仅凭号码、IP 前缀、管理页返回 200 判断已联网。未配置或无匹配接口直接返回不可用，不提交邀请码、不向外连接。实际 [SindreLink 受管客户端](https://github.com/SindreLab/SindreLink/blob/73077c4dc2992f72e55ee8a379c4abc0397a091a/internal/mesh/client_other.go) 尚没有可在 Android/iOS 使用的入网宿主；未实现手机开机组网，不承诺跨两张实际网络已验。

## 验收与边界

在 Node.js 22.18+、OpenSSL 的受控开发环境运行 `node --test qa/loopback-transfer.mjs`。两个测试端点各用独立临时证书、单独的随机监听端口；固定 127.0.0.1，无其他出站目标和重定向。使用 [Node.js 原生 TLS](https://nodejs.org/docs/latest-v22.x/api/tls.html#tlscreateserveroptions-secureconnectionlistener) 的双向证书校验。证书仅供测试、临时生成并清理，测试数据为合成数据；流式用例读写测试专用临时目录，结束时清理。测试控制两侧真人点击将接入的明确同意事件，不代表手机权限或可用性已验。

| 场景 | 证据 |
|---|---|
| 同机回环 A→B、B→A | 131,089 与 65,553 字节；两个独立监听、双方明确同意、双向证书认证，逐字节和 SHA-256 一致。 |
| 拒绝、取消、校验不符 | 发送拒绝零请求、接收拒绝只准备零上传；接收方以 204 明确无需传输，成功返回零字节且不创建会话；待确认时取消不会因迟到同意而发送；上传后取消回环夹具不提交；校验失败不提交且不重试。 |
| SDK 新接收器与独立标准 HTTPS 客户端 | 仅回环、双向验证证书；用户 3 选 2，131089 与 65553 字节并发上传，逐字节一致，拒选项不上传；摘要与仅传输完整性区分，重复请求不二次交付。非官方手机应用。 |
| 流式 HTTPS 宿主 | 真实 Node 双向 TLS、两种发送端：独立标准 HTTPS 客户端及 SDK 发送器。每次 13,104,273 B 逐块落到私有文件后与源 SHA-256 相同；错误摘要不发布且删除暂存，拒收或未入网不读源。仅回环。 |
| H5 / 微信小程序 | 同一生成项目导入模块并编译；H5 浏览器默认明确降级，不发上传请求。微信设备运行未测。 |
| Android 默认收发宿主 | 真实生产 Java TLS/HTTP/流式文件类与独立 Node 端，经 OpenJDK 21 固定回环双向各传 13,104,273 B，SHA-256 相同。主动发件本机取消零请求、远端拒绝不读文件；接收错摘要无交付并清理。Expo 自动链接识别模块；AndroidKeyStore、系统权限、实机及真实 Wi-Fi 尚未验证。 |
| iOS 默认收发宿主 | 前台收件接官方 Network/Security/CFNetwork/Keychain，发件接系统 URLSession；已核 Expo 原生模块解析、6 个 Swift 文件语法。这里没有 macOS/Xcode，未编译运行该版本，未做实体机收发。 |
| 微信 / H5 | 本接口不启动入站 HTTPS 监听；支持的其他传输不受影响。 |
| 正式 LocalSend 应用 / 路由器 | 未接触。仅验自有夹具与规范第 4 节的直传子集，不声称官方客户端互通、LocalSend 断点续传、聊天、发现、防火墙穿越或广域实测。 |

本模块不自动添加互传按钮或进行隐式网络接入。后续真机验收只在已获授权的隔离 Wi‑Fi 用合成文件进行，记录浏览器/微信宿主限制、Android 无 GMS、iOS 本地网络权限和实机双向同意；文件选择可复用项目已有统一文件能力，不在这里另写选择器。

下一道验收门槛：用产品确认界面接入当前前台宿主，再在同一条获明确授权的隔离 Wi-Fi 上用两台指定测试设备双向传输合成文件，并与正式 LocalSend 应用互操作。记录平台/应用版本、方向、字节数/摘要、拒收及取消结果。不要把回环夹具改成监听全部网卡来代替这一步。

## 手机发送一个已选的大文件

`nearby.sendDocument` 在 Expo Android/iOS 模板上走系统 HTTPS，不把文件读进 JS；与 `nearby.sendFile(chat, bytes)` 的 2 MiB WebRTC 消息不是同一路径。设备已核对的收件地址、端口、公开证书和指纹须由应用的联系人流程提供。没有打开接收端或没有选择文件，不自动扫描设备。业务可以自定两个确认界面。

```ts
import {file} from 'sindremobile/storage/file'
import {nearby} from 'sindremobile/connect'

const picked = await file.pick() // 用户点击后调用
if (picked.ok) {
  const sent = await nearby.sendDocument(picked.value, {
    label: '我的设备', to: pairedContact, signal: pageAbort.signal,
    confirm: ({to, name, size}) => confirmFile(to, name, size),
    onProgress: (bytes, total) => showProgress(bytes / total),
  })
  if (sent.ok && sent.value.state === 'received') showSent(sent.value.bytes)
}
```

- 一次一个文件。必须有明确大小，最小 1 B，最大发送 1 GiB，仍受对端可配置的大小/总量限制。对端忽略或拒绝不读取所选文件。没有摘要不声称 SHA-256 校验，已知摘要可传 `sha256`。
- Android 用系统授权的 `content://` 引用或选取器专用缓存文件，通过系统 HTTPS 逐块上传；iOS 优先使用安全作用域或系统选取副本，确认后做有界的私有文件快照再由 URLSession 上传（需要约一份文件大小的临时空间）。退后台、取消、超时和网络改变会停止，不入后台队列，不跨网，不自动重试。大文件断点续传不是 LocalSend v2.2 这个接口的承诺。
- H5/微信不冒充原生直传；可走配对后的 WebRTC 小文件或用户主动系统分享。拒收、无需传输和真正送达有三个不同结果，取消后不保证对方尚未收到。身份固定是关键；不允许关掉 TLS 验证来代替配对。
- 定向命令分别是 `SINDRE_NANOHTTPD_SOURCE=/…/NanoHTTPD.java node qa/android-local-receive.mjs` 和在装有 Xcode 的 macOS 上 `node qa/android-local-receive.mjs apple`，测试只使用两端临时身份、合成数据和同机回环。真实官方客户端及物理手机仍待集中验证。

手机“已连接”不得根据前缀推断。上游 [Linux 受管驱动](https://github.com/SindreLab/SindreLink/blob/73077c4dc2992f72e55ee8a379c4abc0397a091a/internal/mesh/client_linux.go) 依赖桌面系统服务和外部可执行文件，[其他平台回退](https://github.com/SindreLab/SindreLink/blob/73077c4dc2992f72e55ee8a379c4abc0397a091a/internal/mesh/client_other.go) 不建立连接。本库没有调用 Android VpnService 或 iOS Network Extension 自动入网；上述 Node 宿主的已有隧道选择、附近设备通话，都不是移动 VPN。
