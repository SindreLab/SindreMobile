# 文件、数据库与流式网络

本批作为文档能力实现，不代表三端真机已通过；现有 HTTP、认证、重试、上传下载保持不变。

- 文件对象仍使用 `MobileFile`（先由用户选择、下载或应用内部产生）。`file.read(ref)` 得到 Uint8Array；`file.readText(ref)` UTF-8；`file.preview(ref)` 返回 `{kind,mime,bytes,text?,uri?,release()}`，按真实 JPEG/PNG/PDF 头或文本后缀选择只读内容。H5 URI 为临时对象 URL，业务使用后必须 release。没有 HTML/SVG 脚本预览，也不会把文件发送给第三方。Native 只能读现有授权对象；微信限制在明确文件引用。每次默认最多 32 MiB，可显式降低，不是大型文件流处理 API。
- 独立 `pdf.open(ref)`：H5 在直接点击中先取得新窗口再打开已读验的本地 PDF 对象 URL，关闭阅读窗口或调用返回的 `close()` 后释放；微信调用官方 openDocument 查看系统授予的文件。RN 本身未包含 PDF 渲染器，采用 `setPDFViewer()` 显式选装可信阅读器并返回关闭会话，否则 unsupported；不自动转发给第三方或把分享冒充打开。
- ZIP 通过 `setZIPCodec({zipSync,unzipSync})` 接入成熟库（如 fflate 官方 API），不另写压缩算法。解压有 512 项、32 MiB 默认上限，拒绝路径逃逸、重复项；不把归档内容直接覆盖在磁盘上。
- `db.bind(connection)` 绑定官方 Expo SQLite `openDatabaseAsync` 返回的对象，或由 H5 宿主安装并适配选用的 SQLite/WASM；`db.query(sql,[...绑定参数])` 与 `db.execute` 返回 Result；`db.close()`。无宿主不回退内存，微信无默认 SQLite 实现。SQL 由可信业务代码编写，参数不得拼入 SQL；真实数据库需集中验收。
- `storage.backup(['theme','layout'])` 只导出显式普通键，不读取 SecureStore，也不上传。结果是应用可保存的版本 1 JSON；`storage.restore(data)` 默认不覆盖已有键，`{replace:true}` 可覆盖，失败尝试回滚本次修改并如实报告回滚失败。备份不是事务型数据库；应用在恢复期间不得从其他线程或页面同时改这些键，崩溃原子性不承诺。普通缓存不是敏感数据备份。

```ts
import {file,storage,db,websocket,sse,mqtt,tcp,udp} from 'sindremobile'
const pick=await file.pick()
if(pick.ok){const data=await file.read(pick.value); if(data.ok) consume(data.value)}
const connection=await websocket.connect('wss://your-server.example/ws',{onMessage:draw,signal})
if(connection.ok){await connection.value.send('hello');connection.value.close()}
const stream=await sse.connect('https://your-server.example/events',{onMessage:e=>render(e.data)})
if(stream.ok) stream.value.close()
```

WebSocket 使用浏览器/RN WebSocket 或官方微信 SocketTask，SSE H5 使用官方 EventSource（GET，错误即关闭；自定义事件名可选 events）。所有通信均由调用方明确传入 endpoint，返回真实打开状态与结果，不扫描网络、不隐式重连、无默认外部服务器。MQTT 使用 MQTT.js（启动时 `setMQTTConnect(mqtt.connect)`），WSS broker，可订阅、发布、关闭，QoS0 的成功仅表示 SDK 发送，QoS1/2 遵循 broker 应答；订阅拒绝不报成功。TCP/UDP 仅微信官方提供时或通过上述 SDK 绑定的 `setStreamHost`；H5 无原始套接字。UDP 无远端收包应答，发送成功不等于送达；未加密 TCP/UDP 仅用于可信授权局域网设备。每个 driver 可独立绑定，未选装不影响其他平台构建。信令/转发服务器不是此批能力；`setStreamHost({...createNativeSocketHost({tcp:TCPSocket,udp:UDPSocket}),sse:createSSEHost(EventSource)})` 可在原生宿主显式接入与当前 RN 版本兼容的 react-native-tcp-socket、react-native-udp 与 eventsource。三者均非默认依赖。本批只验证接口合同及所选 SDK API；未声称 Expo 58 真机兼容。[后续同步、断点下载、流式 POST 与 WebRTC](SYNC_RESUME_STREAM.md) 已独立实现受支持宿主的公共接口；微信默认仍无 SSE 和会话内流式断点下载；明确传入 `resumeKey` 时可使用上述小程序文件宿主跨启动恢复，不能据此声称真机/合法域名已验。TCP/MQTT 发送超时表示未取得回执，不保证未发送，不能自动重试。

## 官方参考
- [Expo SQLite](https://docs.expo.dev/versions/latest/sdk/sqlite/) · [fflate API](https://github.com/101arrowz/fflate)
- [WHATWG WebSockets](https://websockets.spec.whatwg.org/) · [WHATWG Server-Sent Events](https://html.spec.whatwg.org/multipage/server-sent-events.html)
- [MQTT.js](https://github.com/mqttjs/MQTT.js) · [Taro SocketTask](https://docs.taro.zone/docs/apis/network/websocket/SocketTask)
- [Taro 网络协议能力](https://docs.taro.zone/docs/apis/network)
