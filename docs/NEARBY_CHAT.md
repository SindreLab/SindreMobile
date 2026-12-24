# 当面单聊与双向文件

**调用入口：`nearby.chat(...)`。** 两端在同一内网，各自生成一次性邀请/答复，使用应用选定的可信线下渠道交给对方，核对同一个校验码（任一端缺少系统 SHA-256 时，两端改为核对完整指纹）后双方都点同意。没有云信令、公共 STUN/TURN、中继或后台接收，不打开摄像头、麦克风；也不把微信发现的名字当作身份。内容走 WebRTC 原生有序数据通道，不是 LocalSend 聊天协议。

### 邀请与加入

```ts
import { nearby } from 'sindremobile/connect'

// 成熟业务 UI 提供三个真实用户交互；不要用自动确认替代。
const r = await nearby.chat({
  invite: pastedInvite || undefined, // 发起方不填；接收方粘贴对方的邀请
  exchange: async (local, role, signal) => {
    // 发起方展示自己的邀请，等用户提交对方答复；接收方仅展示自己的答复。
    return role === 'invite' ? showInviteThenReadReply(local, signal) : showReply(local, signal)
  },
  confirm: ({ code }, signal) => showCodeAndAskBothPeopleToCompare(code, signal),
  onText: text => showMessage(text),
  acceptFile: ({ name, size }) => askToReceive(name, size),
  onFile: ({ name, bytes }) => showReceivedFile(name, bytes), // 是否保存、保存在哪里由接收方决定
})
if (!r.ok) return showNotice(r.message)
const peer = r.value // 对象只绑定一个用户已确认的对端
await peer.sendText('审核好了，请查收。')
await peer.sendFile({ name: selected.name, bytes }, {
  confirm: meta => askToSend(meta.name, meta.size),
  onProgress: (delivered, total) => showProgress(delivered / total),
})
peer.close() // 页面退出：销毁连接、终止等待；不会后台重发
```

`exchange` 的值包含一次性局域网信令，可能含本地地址；请当面、安全交换，不记录到日志，不放公共剪贴板/聊天群。可以使用下方离线分页二维码，或者由用户选择的文本交换；库不公开广播或替用户发布邀请。`timeoutMs` 为双方操作总等待时间，默认 120 秒、最长 300 秒；`signal` 可取消配对。

### 当面扫码（不占用云服务）

在 `exchange` 弹层显示邀请码或答复码，用翻页按钮切换，保留文本输入作为替代方案。每页最多 512 字节、四模块白边，不要裁边或反色：

```ts
const pages = await nearby.getSignalCodes(local, role) // role: 'invite' 或 'reply'
if (pages.ok) {
  const page = pages.value.page(1) // 页码 1 … pages.value.total
  if (page.ok) showSquareImage(page.value.imageUri, page.value.width)
  onLeavePage(() => pages.value.close())
}
const reader = nearby.createSignalScanner('reply') // 接收邀请则用 'invite'
async function onScanButtonClick() {
  const part = await reader.scanNext() // 一次点击扫描一页，不循环申请权限
  if (!part.ok) return showNotice(part.message)
  showProgress(part.value.received, part.value.total)
  if (part.value.signal) submitToExchange(part.value.signal) // 扫完仍须核对同一码
}
onLeavePage(() => reader.close())
```

`reader.add(text)` 可以接入已有扫码页，不会打开任意二维码链接。支持倒序和重扫；不同信令、摘要不符、超出 64 页不作为有效邀请。五分钟后或关闭页面需重新生成；没有本机摘要或相机时可以当面交换文本。原生扫描按钮依赖已挂载的 [Expo 相机宿主](CAMERA.md)，手动导入无需相机。此方案是二维码近距离交换，不是 NFC 一碰传或 LocalSend 互操作。

独立图像回读（合成数据）：在测试 Python 环境安装 Pillow 和 `zxing-cpp==3.2.2`，按下文准备 `qa/connect`，运行 `node peer-session.mjs --native-host --qr`。程序从 GIF 像素读码，两端分别恢复本地信令后，经正常核对互发文本和文件；不写出信令、图片或用户文件。

### 收发的实际含义

- 文字最多 4096 字符，收到对端应用的处理确认才报成功，非“已读”。没有接收处理器、用户拒收、断开、等待超时分别返回失败；失败不静默重发。
- 每端同时最多一发一收。文件一次一个、1 字节至 2 MiB，16 KiB 一片，仅收到上一片回执才继续；双方明确同意并用宿主标准 SHA-256（浏览器 Web Crypto，原生 Expo Crypto） 检查内容后，接收方处理成功才确认完成。没有默认自动重连和持久保存；同一运行进程可选下述受限续传。
- 仅接受本服务的数据通道、局域网 host 候选。网络禁用设备直连或宿主拿不到可用候选时返回不可用，而不是尝试外部服务器。关闭/超时不保证对方已回滚已显示的文字或已收下的文件。
- 没有默认的可信物理身份或持久设备列表。核对码用于双方通过独立可信渠道核对本次会话；显示名字、IP、二维码在不可信渠道转发都不能证明对方是谁。

### 断线后补发剩余字节

默认不保存断点。业务可为**一个经用户确认的联系人**持有单独缓存，在和同一个人重新核对配对码后复用。不要按发现名称、IP 猜测身份，也不要多人共用同一缓存：

```ts
const receiveCache = nearby.createReceiveCache() // 每个联系人一个；不写磁盘
// 第一次和重连后的 nearby.chat 都传同一个缓存，仍分别核对新会话，并展示每次接收确认。
const handlers = {
  receiveCache,
  acceptFile: meta => askToReceive(meta.name, meta.size, meta.resumeBytes ?? 0, meta.previouslyReceived ?? false),
  onFile: ({ name, bytes }) => saveOrDisplayChosenFile(name, bytes),
}
await peer.sendFile(file, {
  confirm: askThisSend,
  onResume: ({ offset, alreadyReceived }) => showResume(offset, alreadyReceived),
})
receiveCache.clear() // 联系人切换/用户清除时调用，抹掉此前暂存的片段及回执
```

缓存五分钟自动失效，最多暂存最近一个文件（上限 2 MiB），只复用**同名、同大小且 SHA-256 相同**的文件。原接收端确认过的完整 16 KiB 片段可以跳过，最终仍须对整份文件校验。完整接收回执只在应用处理成功后保留；短时间内手动重发并再次确认时可以不重复收件。`resume:false` 可强制完整重发。进程退出、超期、换联系人或手动清空后从头传；不是后台下载、断电恢复或持久的既读凭证。

回环实测：`cd qa/connect && node resume-session.mjs`。真实 WebRTC 传输 131,089 字节，在 32,768 处断开两个端点并重新配对，后一次线上只发 98,321 字节，得到一致文件；再次交互确认未增加线上字节，没有重复调用收件处理器。

### 三至八人的局域网群聊

不经过服务器，不把用户文件或消息广播给扫描出的设备。每台设备先和其他成员分别建立已确认的 `nearby.chat`（三人共三条双向连接），然后按同一个房间标识、标题、成员名单加入。用户看到整张名单并同意后才会收发这间房的消息；显示名是本机选定的会话标签，不是网络证明的真实身份。

```ts
const joined = await nearby.createRoom({
  id: 'review-42', name: '设计讨论', self: '小陈',
  members: [{ name: '小吴', peer: wuSession }, { name: '小周', peer: zhouSession }],
  confirm: roster => showRosterAndAsk(roster.members),
  onText: ({ from, text }) => showRoomMessage(from, text),
})
if (joined.ok) {
  const sent = await joined.value.sendText('可以看新版了')
  if (sent.ok) showDelivery(sent.value.state, sent.value.delivered, sent.value.failed)
  onLeavePage(() => joined.value.close())
}
```

其他成员也使用同一 `id/name`，把自己的名字填入 `self`，`members` 只传其他人。只配对但没加入同一名单时，不会把群消息降级为单聊。结果区分全部收到、部分收到、无人收到，并逐人列出；收到表示对端应用处理完成，不是人已读。离开不关闭单聊，已出发的消息不保证撤回。不自动拉人、补发、转发，不提供离线历史或群文件。变更成员请重新确认新名单；每条单聊最多绑定四个房间。

`cd qa/connect && node room-session.mjs` 使用 3 个应用身份、3 对仅回环的真实 WebRTC 会话：各自发言并取得 6 个接收回执；一人退出后明确报告部分送达。这不是三台实体设备，也不是微信原生群聊。

### 扫码 / 轻触联系人卡片发文件

第一次先用上面的当面配对建立会话。之后可用固定的短 ID 挑选已经确认的收件人，减少临发文件时选错同名人员的机会。卡片不包含姓名、地址、身份凭证、文件或连接邀请；复制一张卡不能冒充那个人。

```ts
const contacts = [{ id: 'desk-west-04', name: '西侧工位', peer: verifiedChat }]
const card = await nearby.getContactCard('desk-west-04')
if (card.ok) showImage(card.value.imageUri) // 也可用支持 NDEF 的工具把 card.value.ndef 写入自己的空白标签
const confirm = ({ name, file }) => askUser(`把 ${file.name}（${file.size} 字节）发给「${name}」？`)
await nearby.scanSend(file, { contacts, confirm }) // 一次点击只读一个码
// 已接入 sindremobile/hardware/nfc 的构建：import { nfc } from 'sindremobile/hardware/nfc'
await nearby.touchSend(file, { contacts, confirm, read: nfc.read })
```

NFC 只从被用户轻触的 NFC Forum Text 标签选择目标，**不是两部手机相碰就能配对**，也不会把文件写到标签上；数据仍走已核对的加密单聊，收件人还须单独确认。ID 取 8–64 个 ASCII 字母、数字、下划线或连字符，列表仅含本机已配对且未关闭的联系人。设备没有读头、未知或多个不一致卡片、无权限或取消都不会改发给别人；可回到现有的手动选择发送。只支持与普通单聊相同的 1 字节到 2 MiB 单个文件。

`node qa/connect/peer-session.mjs --native-host --qr --contact` 用 ZXing-C++ 独立解出联系人二维码实际像素，以标准 NDEF Text 数据替代实体读头，在两个仅回环的 WebRTC 对端双向逐字节核对 131089 和 65553 字节。未用物理标签、相机或两台手机验收。原生 NFC/摄像头由各自硬件宿主提供；没有已验证的读头不要显示「轻触成功」。

### 只发给当前所选的人：文字、批量、剪贴板

```ts
const to = { name: '接收工作台', peer: verifiedChat }
await nearby.sendText('下一组已准备好', { to })
await nearby.sendFile(file, { to, confirm: ({ to, value }) => askToSend(to, [value]) })
const sent = await nearby.sendFiles(files, { to, confirm: ({ to, value }) => askToSend(to, value) })
if (sent.ok) showFileResults(sent.value.files)  // delivered / declined / failed / not_attempted
await nearby.shareClipboard({ to, confirm: ({ to, value }) => showFullTextAndAsk(to, value) })
```

批次锁定已核对的目标及最多 16 个文件（每个不超过 2 MiB、总计不超过 16 MiB），发送者一次看到完整清单，接收者逐件决定。拒收一项不妨碍下一个；连接断开或用户取消后不继续发，已收到的不会重复发送。传文件只提供给接收者的应用回调，自行选择保存位置。

剪贴板必须由用户点击「读取并预览」；确认提示接收者及**完整文本**后才会传到普通单聊，不读取历史、不监视变化、不向收件人的系统剪贴板写入。最多 4096 个字符，不截断。H5 需要前台 HTTPS/localhost 与浏览器手势及权限；微信使用系统 [getClipboardData](https://developers.weixin.qq.com/miniprogram/dev/api/device/clipboard/wx.getClipboardData.html)；仓库 Expo 模板默认惰性绑定 [Expo Clipboard](https://docs.expo.dev/versions/latest/sdk/clipboard/) 并要求前台。若系统不允许，用户可自行粘贴，再传 `{ to, text: pastedText, confirm }`，不会再次读系统。SDK 缺少宿主时明确返回不可用，不自动读取任何剪贴板。

在同一台机器的两个真实 WebRTC 端点上可运行 `node qa/connect/peer-session.mjs --native-host --sharing`：三个文件 32001、32002、32003 字节逐件比对，合成剪贴板仅在一次预览后发出；不代表已读取真实手机或个人剪贴板。

### 平台与实测边界

| 场景 | 提供 | 尚不能据此声称 |
| --- | --- | --- |
| H5 安全上下文 | 浏览器自带标准 WebRTC / Web Crypto；真实浏览器无内网候选时明确失败 | 不能保证系统网络策略、AP 隔离后仍可直连 |
| Android / iOS App | 仓库 Expo 模板惰性注册 `react-native-webrtc` 和 `expo-crypto`；Dev Client/原生包重新编译后，业务直接调用同一个 `nearby.chat`。不使用全局补丁，不采集音视频；自建宿主可复用 `configureNativeChat` | 标准 Expo Go 没有这组自定义原生模块；尚未做真机/上架包双端验收 |
| 微信小程序 | Android 微信可使用[固定服务发现](LAN_PAIRING.md)；没有通用数据通道时明确不支持聊天 | 不把被发现当成已配对、已传文件 |
| 限回环 QA | 两个独立的标准 WebRTC 端（werift 仅在 QA），双向文字、131089 / 65553 字节文件逐字节一致、拒收无文件 | 不是两个实体设备，也不是 LocalSend 客户端 |

**配对版本**：新邀请前缀是 `sindre-peer/2`。两端各自明示建立同一条有序、无限重传的已协商通道（id 0）；这避免 Android 入站事件不提供真实子协议时误判、或为了兼容而接受未知通道。如果另一端只认旧邀请，请先更新再发起。浏览器仍可接收满足原检查的 `sindre-peer/1` 邀请。版本、通道和指纹不符均不会进入应用会话。实现依据：[Android 原生库的数据通道实现](https://github.com/react-native-webrtc/react-native-webrtc/blob/155.0.2/android/src/main/java/com/oney/WebRTCModule/PeerConnectionObserver.java)、[Expo Crypto](https://docs.expo.dev/versions/latest/sdk/crypto/)。

复现：`cd qa/connect && bun install --frozen-lockfile && node peer-session.mjs && node peer-session.mjs --native-host`。第二种注入受控宿主（没有全局 Web Crypto）并经两个仅回环的真实 WebRTC 端点，不替代 Android/iPhone 真机互通。浏览器用例 `node qa/nearby-chat.mjs` 需要可用的 Chromium 和允许生成本地 ICE 候选的测试网络；没有候选时用例失败，不将失败算成通过。仍需使用不同品牌手机，在无互联网的同一无线网实测系统权限、后台、真实设备互发现和最后一跳。
