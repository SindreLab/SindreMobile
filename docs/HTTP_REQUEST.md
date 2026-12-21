# HTTP 请求

```ts
import { http } from 'sindremobile'

// 常见写入返回 JSON 正文；204、205 返回 undefined。
const note = await http.post<{ id: string }>(url, { title: '第一条记录' })

// 完整接口保留状态和可读取的响应头。head.data 为 undefined。
const head = await http.request(url, { method: 'HEAD' })
const edit = await http.request<{ title: string }>(url, { method: 'PUT', json: { title: '新标题' } })
```

- `http.request(url, { method?, json?, headers?, responseType?, signal?, timeout? })`：默认 GET、JSON、10 秒；返回 `{ status, headers, data }`。空正文的 204/205 与 HEAD 不解析 JSON。普通 200 若需要文本（包括空串），请传 `responseType: 'text'`。头名称统一为小写；浏览器只返回 CORS 允许读取的响应头，SDK 不暴露 Set-Cookie。
- `http.post(url, json, options?)` 是快捷调用，直接给正文；需要状态、响应头或任务句柄用 `request`。现有 `http.get<T>(url)` 仍直接返回 JSON 正文。仅需通用接口也可 `import { request, post } from 'sindremobile/network/http'`。
- `const task = http.request(url, options); task.cancel()`。也可传 `signal`；`task.cancel()` 不依赖小程序提供全局 AbortController。**取消或超时只结束客户端等待，不能回滚服务端可能已经完成的写入**。SDK 不重试（包括 POST）。需要防重复提交请用服务端幂等键；SDK 不暗中改写请求方法。
- 只接受应用明确提供的 HTTPS 地址。JSON 不从表单或二进制猜测；文件走独立文件传输接口。自定义头可用于应用显式授权，SDK 不注入凭据、不开启带 Cookie 的跨站请求，不记录地址、正文、令牌。请勿在 URL 中放令牌。安装不需新运行时依赖。
- 非 2xx 用 `HttpError.status`；超时/取消、输入错误、未适配平台、网络异常用 `HttpRequestError.reason`；无效 JSON 用不含原响应正文的 `SyntaxError`。收到 409、429 或 503 均不自动重新写入。

| 环境 | 可调用方法 | 实测和限制 |
| --- | --- | --- |
| H5 | GET、POST、PUT、PATCH、DELETE、HEAD、OPTIONS | 标准 Fetch；写入请求不跟重定向，避免将正文重复提交给另一个地址。自动化只连本机 HTTPS 临时夹具，不代表真实生产接口验收。 |
| 微信 | GET、POST、PUT、DELETE、HEAD、OPTIONS | 用 Taro 原生请求；即使 Taro 联合类型含 PATCH，[微信官方 RequestOption](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.api.d.ts) 未列出，所以 PATCH 在发送前报 `unsupported_method`。微信重定向和合法域名由宿主控制；写接口应提供最终直达地址。小程序编译/契约不等于真机。 |
| Android/iOS 原生 | Expo 58.1.4 下，实验支持 GET、HEAD、OPTIONS（全部不跟重定向） | [原生适配说明](NATIVE_HTTP.md)。独立 `sindremobile/network/http` 子入口；写入报 `unsupported_method`，其他宿主或未经核对版本返回 `unsupported_platform`，不回退到全局 fetch。真机未验，不计入发布完成。 |

开发复验：在仓库根与 `qa/` 各执行 `bun install --frozen-lockfile` 后，根目录执行 `bun run typecheck`、`bun run test` 和 `bun test`。浏览器联测为 `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chromium node qa/http-request.mjs`，使用临时本机 HTTPS 与内存记录，无真实账号、数据库或业务服务。本次不包含登录刷新、拦截器、原生文件或长连接。
