# HTTP 请求

```ts
import { http } from 'sindremobile'

// 常见写入返回 JSON 正文；204、205 返回 undefined。
const note = await http.post<{ id: string }>(url, { title: '第一条记录' })

// 完整接口保留状态和可读取的响应头。head.data 为 undefined。
const head = await http.request(url, { method: 'HEAD' })
const edit = await http.request<{ title: string }>(url, { method: 'PUT', json: { title: '新标题' } })
```

- `http.request(url, { method?, json?, headers?, responseType?, signal?, timeout?, idempotencyKey? })`：默认 GET、JSON、10 秒；返回 `{ status, headers, data }`。空正文的 204/205 与 HEAD 不解析 JSON。普通 200 若需要文本（包括空串），请传 `responseType: 'text'`。头名称统一为小写；浏览器只返回 CORS 允许读取的响应头，SDK 不暴露 Set-Cookie。
- `http.post(url, json, options?)` 是快捷调用，直接给正文；需要状态、响应头或任务句柄用 `request`。现有 `http.get<T>(url)` 仍直接返回 JSON 正文。仅需通用接口也可 `import { request, post } from 'sindremobile/network/http'`。
- `const task = http.request(url, options); task.cancel()`。也可传 `signal`；`task.cancel()` 不依赖小程序提供全局 AbortController。**取消或超时只结束客户端等待，不能回滚服务端可能已经完成的写入**。SDK 不重试（包括 POST）。需要防重复提交时由服务端实现幂等，并在 options 传 idempotencyKey；SDK 不暗中改写请求方法。
- 只接受应用明确提供的 HTTPS 地址。JSON 不从表单或二进制猜测；文件走独立文件传输接口。自定义头可用于应用显式授权，SDK 不注入凭据、不开启带 Cookie 的跨站请求，不记录地址、正文、令牌。请勿在 URL 中放令牌。安装不需新运行时依赖。
- 非 2xx 用 `HttpError.status`；超时/取消、输入错误、未适配平台、网络异常用 `HttpRequestError.reason`；无效 JSON 用不含原响应正文的 `SyntaxError`。收到 409、429 或 503 均不自动重新写入。

| 环境 | 可调用方法 | 实测和限制 |
| --- | --- | --- |
| H5 | GET、POST、PUT、PATCH、DELETE、HEAD、OPTIONS | 标准 Fetch；写入请求不跟重定向，避免将正文重复提交给另一个地址。自动化只连本机 HTTPS 临时夹具，不代表真实生产接口验收。 |
| 微信 | GET、POST、PUT、DELETE、HEAD、OPTIONS | 用 Taro 原生请求；即使 Taro 联合类型含 PATCH，[微信官方 RequestOption](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.api.d.ts) 未列出，所以 PATCH 在发送前报 `unsupported_method`。微信重定向和合法域名由宿主控制；写接口应提供最终直达地址。小程序编译/契约不等于真机。 |
| Android/iOS 原生 | Expo 58.1.4：GET/HEAD/无正文 OPTIONS；后端支持幂等键时可选 POST/PUT/PATCH/DELETE。全部不跟重定向 | [原生适配说明](NATIVE_HTTP.md)。独立 `sindremobile/network/http` 子入口；未显式选用幂等契约的写入仍报 `unsupported_method`，其他宿主或未经核对版本返回 `unsupported_platform`，不回退到全局 fetch。真机未验，不计入发布完成。 |

开发复验：在仓库根与 `qa/` 各执行 `bun install --frozen-lockfile` 后，根目录执行 `bun run typecheck`、`bun run test` 和 `bun test`。浏览器联测为 `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chromium node qa/http-request.mjs`，使用临时本机 HTTPS 与内存记录，无真实账号、数据库或业务服务。长连接不属于此接口。

## 一个后端复用一个客户端

```ts
import { createClient } from 'sindremobile'
const orders = createClient({ baseURL: 'https://api.example.com/v1', timeout: 30000 })
const items = await orders.get('orders')
```

跨模块共享同一业务后端时可建立带配置的实例。无需认证或拦截器时无需配置；不使用全局环境变量，也不内置登录服务。

```ts
const orders = http.createClient('https://api.example.com/v1', {
  auth: { token: () => session.accessToken, refresh: signal => session.refresh(signal) },
  before: () => ({ 'X-Client': 'mobile' }),
  after: ({ status, ms, attempts }) => metrics.record({ status, ms, attempts }),
  retries: 1,
})
const task = orders.request('orders', { method: 'GET' })
const result = await task // 或 task.cancel()
```

- 只接收实例地址下的相对路径。H5 和原生不跟随跳转；微信不提供相同重定向开关，业务应配置可信的最终合法域名，不在须重定向的地址使用凭据。
- 凭据由应用按请求提供，不持久化。安全方法或显式带幂等键的写入收到 401 时可共享一次刷新并重发；无键写入不因此重放。多个并发 401 只发起一次刷新，刷新应遵守传入的取消信号，超时会释放实例的等待状态。单项取消不影响其他调用。不要将刷新请求再指向带同一刷新回调的客户端。
- `before` 一次性补充业务请求头；`after` 只给方法、尝试次数、结果、状态、耗时，不提供 URL、凭据、文件或正文。不默认打印任何日志。
- 网络异常或 502/503/504 只对安全或显式幂等方法按配置重试，默认 0、最多 2 次；所有尝试共用调用者的总超时。所有写入仍需遵守目标平台 / 后端契约。

- 同一实例也可直接 `orders.upload('/uploads/new', { file, protocol: 'tus', onProgress })`、`orders.download('/models/crown.stl')`。文件任务复用受信基础地址和超时，不自动转发 JSON 的认证头或执行刷新/重试；需认证的业务先向后端领取专用文件资源。详情见[文件传输](FILE_TRANSFER.md)。
- 原生 `network.getStatus()` 可使用宿主可选的 [Expo Network](https://docs.expo.dev/versions/latest/sdk/network/)（`npx expo install expo-network` 后重新构建宿主）；未装返回 `unsupported`。它只读系统连接态，不读 IP、SSID 或 MAC，也不发送探测。不等同于业务服务可达性。
