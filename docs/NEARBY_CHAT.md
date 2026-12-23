# 当面单聊与双向文件

**调用入口：`nearby.chat(...)`。** 两端在同一内网，各自生成一次性邀请/答复，使用应用选定的可信线下渠道交给对方，核对同一个校验码（任一端缺少 Web Crypto 时，两端改为核对完整指纹）后双方都点同意。没有云信令、公共 STUN/TURN、中继或后台接收，不打开摄像头、麦克风；也不把微信发现的名字当作身份。内容走 WebRTC 原生有序数据通道，不是 LocalSend 聊天协议。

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

`exchange` 的值包含一次性局域网信令，可能含本地地址；请当面、安全交换，不记录到日志，不放公共剪贴板/聊天群。二维码若装不下，支持明确选择的文本/文件交换；库不拆分、公开广播或替用户发布邀请。`timeoutMs` 为双方操作总等待时间，默认 120 秒、最长 300 秒；`signal` 可取消配对。

### 收发的实际含义

- 文字最多 4096 字符，收到对端应用的处理确认才报成功，非“已读”。没有接收处理器、用户拒收、断开、等待超时分别返回失败；失败不静默重发。
- 每端同时最多一发一收。文件一次一个、1 字节至 2 MiB，16 KiB 一片，仅收到上一片回执才继续；双方明确同意并用 Web Crypto 的 SHA-256 检查内容后，接收方处理成功才确认完成。大文件、保存到设备、自动重连/断点续传不属于本版本。
- 仅接受本服务的数据通道、局域网 host 候选。网络禁用设备直连或宿主拿不到可用候选时返回不可用，而不是尝试外部服务器。关闭/超时不保证对方已回滚已显示的文字或已收下的文件。
- 没有默认的可信物理身份或持久设备列表。核对码用于双方通过独立可信渠道核对本次会话；显示名字、IP、二维码在不可信渠道转发都不能证明对方是谁。

### 平台与实测边界

| 场景 | 提供 | 尚不能据此声称 |
| --- | --- | --- |
| H5 安全上下文 | 浏览器自带标准 WebRTC / Web Crypto；真实浏览器无内网候选时明确失败 | 不能保证系统网络策略、AP 隔离后仍可直连 |
| Android / iOS App | 应用可通过 `createConnection` 提供匹配 W3C 接口、执行标准 DTLS 远端指纹校验的原生 WebRTC 宿主；默认不打包原生库 | 未做实体机、Expo Dev Client 或上架包双端验收 |
| 微信小程序 | Android 微信可使用[固定服务发现](LAN_PAIRING.md)；没有通用数据通道时明确不支持聊天 | 不把被发现当成已配对、已传文件 |
| 限回环 QA | 两个独立的标准 WebRTC 端（werift 仅在 QA），双向文字、131089 / 65553 字节文件逐字节一致、拒收无文件 | 不是两个实体设备，也不是 LocalSend 客户端 |

复现：`cd qa/connect && bun install --frozen-lockfile && node peer-session.mjs`。浏览器用例 `node qa/nearby-chat.mjs` 需要可用的 Chromium 和允许生成本地 ICE 候选的测试网络；没有候选时用例失败，不将失败算成通过。仍需使用不同品牌手机，在无互联网的同一无线网实测系统权限、后台、真实设备互发现和最后一跳。
