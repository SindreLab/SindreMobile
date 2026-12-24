# Expo 原生 HTTP

从 `sindremobile` 的 `http` 或子入口 `sindremobile/network/http` 调用，签名与 H5、微信一致。原生用宿主已有的 **Expo 58.1.4**，不回退到 React Native 全局 fetch；宿主缺失或版本不匹配报 `unsupported_platform`。

```ts
const { data } = await http.request<{ title: string }>(url)
const { status } = await http.request(url, { method: 'HEAD' })
// operationId 是业务为本次操作分配并保存的标识；重试同一操作时复用。
const saved = await http.post(url, { title: '示例' }, { idempotencyKey: operationId })
```

- 读：GET、HEAD、无正文 OPTIONS 不需要键。写：POST、PUT、PATCH、DELETE 仅对明确支持下面契约的 HTTPS 接口开放。没有 `idempotencyKey` 时仍在序列化正文前报 `unsupported_method`。显式字段与自填同名请求头不能并用。
- 所有方法均关闭重定向、隐式 Cookie，不接受方法覆盖头。默认超时 10 秒；可传 `signal` 或调用任务的 `cancel()`。取消/断线不等于撤销服务端已经执行的操作。
- **服务端条件**：后端须原子地按当前用户、目标资源、方法和键去重；同键同内容复用已完成的结果，同键不同内容拒绝（例如 409），并发和重连不能重复执行。键的保留期须覆盖重试窗口。上传按文件和业务字段判断内容，不以每次变化的 multipart boundary 为准。不能满足条件的后端不要传键。普通字符串或随机换一个键不提供去重保证。
- SDK 将键原样发送为 `Idempotency-Key`，接受 1–128 位 ASCII 字母、数字、点、下划线、连字符和冒号，首位为字母或数字。不要在键里放姓名、账号或令牌。底层 request 不自动重试；可选 createClient 的重试条件见[网络客户端](HTTP_REQUEST.md#一个后端复用一个客户端)。Expo Android/OkHttp 在特定条件下可能重发，**不保证线缆上仅一次**，幂等指的是业务操作只执行一次。
- 上传下载的文件来源、大小与真实进度限制见[文件传输](FILE_TRANSFER.md)。其他平台见 [HTTP 请求](HTTP_REQUEST.md)。

## 验证边界

`node qa/native-http-local.mjs`：真实本机 HTTPS、307/308 目标零请求、取消与超时。`node qa/native-write-local.mjs`：SDK 原生入口发送真实 HTTPS；服务端校验四种写方法、同键重试/冲突、multipart 文件字节、tus 的服务端偏移和并发 401 刷新。CI 另用锁文件完整性校验过的 Expo 58.1.4 发布包序列化相同 multipart 报文。使用合成文件选择器和 Node socket；不代表 Android OkHttp、iOS URLSession、系统选取或设备网络已实测。

依据：[Expo Fetch](https://docs.expo.dev/versions/latest/sdk/expo/#fetch-api)、[Expo 58.1.4 锁定发布包](https://www.npmjs.com/package/expo/v/58.1.4)、[OkHttp 的重试与跟进](https://github.com/square/okhttp/blob/master/okhttp/src/commonJvmAndroid/kotlin/okhttp3/internal/http/RetryAndFollowUpInterceptor.kt)。不强制安装新的运行时依赖。
