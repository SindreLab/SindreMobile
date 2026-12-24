# 断点下载、业务同步与流式通信

本批是对 P1 HTTP、#30 文件与流式网络公共入口的增量，不替换已有 http.download、HTTP 认证、LocalSend、受信 nearby.chat/createRoom。没有默认服务器、网络探测、公共 STUN/TURN、隐式重试或上传本地数据。最终三端设备及真实部署服务仍须统一验收。

## 真实断点下载

```ts
import {download} from 'sindremobile'
const task=download.resumable(authorizedHTTPSURL)
let result=await download.resume(task,{signal,onProgress:renderBytes})
// 网络断开/用户暂停后，继续使用同一 task。
console.log(task.getStatus()) // 真实局部字节数和总数
result=await download.resume(task,{signal:nextSignal})
if(result.ok&&result.value.done) useNewFile(result.value.file!)
```

- 原有 `await http.download(url)` 一次性下载不变；也可通过 http.download.resumable/resume 调用本批。
- 强 ETag、Content-Length、未压缩表示、HTTP 206 Content-Range 起点/结束/总量，逐项核对后才追加；Range 使用 If-Range 防止版本改变。服务返回200整文件、弱验证器、无 CORS 可读验证头、长度错误或版本改变时明确提示，不用重新下载伪装续传。
- H5 Blob 会话保存已读局部字节（默认最大256MiB，可配置 maxBytes）；原生复用锁定 Expo fetch/FileHandle 的 offset 在应用私有缓存追加，最终经现有授权链路交付 MobileFile 而非任意路径。微信默认缺少验证过的流式追加宿主，返回 unsupported。句柄保持在同一应用会话；应用进程退出后的自动持久恢复未实现。若不再需要局部数据，请显式 `await task.discard()`；暂停不删除，完整交付后不可通过任务删除业务文件。
- HTTP 服务必须支持 Range、强 ETag 和身份一致的内容。H5 跨源服务需暴露 ETag/Content-Length/Content-Range/Content-Encoding，并允许 Range/If-Range。未具备这些条件建议明确使用原一次性下载而非自动回退。

## 业务离线同步

```ts
import {createSync} from 'sindremobile'
const worker=createSync({
  allowsSync:()=>businessUserConsented,
  local: {
    pending: (limit,signal)=>myDatabase.readPending(limit,signal),
    commit: (expected,reply)=>myDatabase.commitIfVersionMatches(expected,reply),
  },
  remote: {exchange:(batch,signal)=>myService.exchange(batch,signal)}
})
const result=await worker.start({limit:100,signal})
```

也可全局绑定 `sync.configure(port)` 再 `sync.start()`。调用方的数据库驱动负责事务内比较游标和本地待同步操作、应用变更、仅确认服务明确 acknowledged 的操作、推进游标；服务必须依据变更 id 幂等，提供游标、确认和冲突。没有业务默认覆盖策略，冲突记录随结果返回。数据通过有界 JSON 快照，拒绝未发送的确认、重复确认、矛盾冲突；失败不推进虚构游标，不静默选择服务。start 默认一批，不自动定时联网，业务可在用户授权的前台触发下一批。stop/AbortSignal 取消读取或交换；事务开始后等待真实提交结果，不能假称中断成功。未绑定主机/授权失败明确降级；没有默认云数据库。原子性由所选真实事务驱动负责，通用模块不模拟 SQLite、多库同步或生产服务。

## 流式 POST SSE
H5 本地明确安装官方协议解析器 [eventsource-parser](https://github.com/rexxars/eventsource-parser) v4+，一次绑定后使用：
```ts
import {sse,setEventSourceParser} from 'sindremobile'
import {createParser} from 'eventsource-parser'
setEventSourceParser(createParser)
const outcome=await sse.post(authorizedServiceURL,{content:userInput},{
 signal,timeout:60000,onEvent:e=>append(e.data)
})
// 或消费 sse.iteratePost(url,body,options) 的真正 AsyncIterable；适用于显式 ai.stream 服务适配。
```
使用标准响应流解码和成熟 SSE 解析器，验证 content-type/status、控制缓冲、真实逐事件交付及取消。响应截断/错误不重放已接收事件。无默认重连或默认身份密钥；POST 只发一次。RN 复用 P1 锁定 Expo fetch，必须提供服务器实际支持的 idempotencyKey；缺少可读流/解析器或小程序默认降级。

## 通用 WebRTC（不重造受信附近会话）
`webrtc.connect(peer,'userscope',{signal,onMessage})` 只从**调用方明确选择、已经配置业务信令**的 RTCPeerConnection 创建数据通道，并等真实 open；
接收方用 `webrtc.attach(event.channel,{signal,onMessage})` 接管同一业务数据通道。接口沿用统一 Channel（send/subscribe/close/finished），只关闭自己接管的通道，不关闭宿主整个 peer；默认不启摄像头/麦克风、不内置公网信令或 STUN/TURN、不主动创建 peer。原生可接应用显式安装且版本兼容的 WebRTC SDK 的通道对象；H5 实际使用标准 DataChannel；微信默认无裸通道。受信局域网聊天/文件使用已有 nearby.chat/createRoom 管理双侧同意，不绕过它们。

## 验收边界
开发测试验证真实局部字节及 Range/If-Range、版本变化、取消、幂等批次、实际 SSE 解析、WebRTC 适配器事件和边界，不等同于在真实手机与应用服务之间完成往返。须按合包顺序与已交付 P1、#30、附近连接、业务模板一并构建及回归。
