# 选择、上传和下载文件

从用户点击开始。选择文件不会上传；选择成功后也不会自动上传。在支持上传的平台上，只有显式调用 `http.upload` 才发送。网络 API 需要可信的完整 HTTPS 地址。

```ts
import { file, http } from 'sindremobile'

const picked = await file.pick()
if (picked.ok) {
  // 业务后端支持幂等契约才传此键，同一次操作重试仍用同一键。
  const responseText = await http.upload(uploadURL, { file: picked.value, idempotencyKey: operationId })
}
const downloaded = await http.download(downloadURL)
```

- `file.pick()` 选择一个文件。取消返回 `{ ok: false, reason: 'cancelled' }`；权限拒绝、设备不可用和不支持分别说明。请直接在点击回调里调用，不要启动后自动弹窗。
- `http.upload(url, { file, field?, form?, timeout?, signal?, onProgress?, idempotencyKey? })` 发送 multipart POST。默认字段名 `file`，`form` 可加普通文本字段，成功返回原始响应文本（服务端若返回 JSON，由调用方按约定解析）。不自动重试 POST。字段名由服务端确定；微信不承诺将原文件名作为远端文件名。
- `http.download(url, { timeout?, signal?, onProgress? })` 发 GET，2xx 后得到 `MobileFile`。H5 为内存 `blob`，微信为临时 `path`，均可原样传给 `http.upload`；Expo 原生为应用私有缓存的 `path`，可用原始返回对象显式上传。不创建永久文件、不自动保存到用户下载目录，默认 multipart 模式不支持分片或断点续传。
- 两个传输均可直接 await，或用 `const task = http.download(url); task.cancel()`。不要求小程序有全局 AbortController。默认超时 60 秒，单位毫秒。加载进度 `{ loaded, total?, percent? }` 来自平台实际传输的字节（上传可含 multipart 开销）。未给总大小就不报百分比；进度 100 不代表服务端成功。
- 非 2xx 抛 `HttpError`（`status`），超时/取消/平台缺失等抛 `TransferError`（`reason`）。两者从根入口按需导入；`sindremobile/storage/file` 与 `sindremobile/network/transfer` 也可单独导入。
- SDK 不记录文件名、路径、URL、正文或访问凭证；不自动添加 Token。浏览器遵循 CORS 与同源 cookie 策略，不启用跨源凭据；微信按应用的合法域名、HTTPS 和平台文件体积要求工作。临时文件请勿跨会话当作永久文件。

| 环境 | 文件选择 | 上传 / 下载 | 验收边界 |
| --- | --- | --- | --- |
| H5 | 浏览器原生单文件选择；旧 WebView 不支持取消事件时明确返回不支持 | XHR/FormData + Blob，含进度、取消、超时 | 本机 HTTPS + Chromium 消费端验证；不是 iOS/Android 原生 |
| 微信小程序 | `chooseMessageFile`，仅可选微信会话文件，不是系统任意目录 | Taro 的 `uploadFile`、`downloadFile` 与临时路径 | 消费页面编译；适配契约用可控任务验证，账号、合法域名、手机授权与实网仍待真机 |
| Android / iOS（内置 Expo 宿主） | 用户点击调用系统文档单选；返回临时本地引用，不申请整盘权限 | 下载：匿名 HTTPS GET 分块写应用缓存，支持取消、超时和字节进度。上传：后端支持幂等键时可传本次会话所选/下载的文件（≤8 MiB）；multipart 不提供发送进度。tus 可逐块报告后端已确认字节 | 已验入口契约、本机 HTTPS 和临时磁盘；不能据此宣称真机文件授权、提供程序或网络验收通过 |
| 其他原生宿主 | 无匹配插件时返回 `unsupported` | 无独立 Expo Fetch/文件系统时不发请求 | 安装/导入 SDK 本身不读文件、不请求权限 |

### 原生使用说明

- 内置模板已有 Expo 58.1.4 和 expo-file-system 58.0.18，无须在 H5/微信工程额外安装。原生文件选择只响应业务显式调用；把它放到点击回调里。返回的 `file://` 或 Android `content://` 引用不应跨会话持久化；提供程序可能不给大小，文件名也可能是 URI 末段而非系统显示名。
- 原生下载成功的 `path` 指向应用私有缓存，而不是系统下载目录；`name` 仅用于显示，不参与落盘路径。文件仅在完整写入并成功关闭后交付。取消、超时、写入失败或部分响应时尝试清除本次残片，不删除其他文件。不支持 Range、断点续传、重定向或后台任务。
- 原生上传仅接受本次会话 `file.pick()` 或 `http.download()` 交付的原始对象；不重新解释路径、不接收复制对象或其他模块的同形引用。
- 上传时传后端已约定的 `idempotencyKey`，无此约定则不发送，详见[原生 HTTP](NATIVE_HTTP.md)。Expo 的 multipart 编码需整包内存，按实际读取量限制文件 ≤8 MiB；允许提供程序不给大小，超过上限返回 `invalid_input`。字段名限 ASCII 字母/数字、点、下划线、连字符；额外字段最多 32 个，文本合计最多 16,384 个 UTF-16 代码单元。
- 支持取消和超时；Expo Fetch 不给出 multipart 上传发送字节事件，此模式下原生传入 `onProgress` 将在读取/发送前返回 `unsupported`。不要显示虚假百分比，可用不定进度的“正在上传”。H5、微信会把显式幂等键透传给后端；浏览器跨域服务需允许该请求头。

### 大文件或需要可信的原生上传进度

```ts
await http.upload(emptyUploadURL, { file: picked.value, protocol: 'tus', onProgress: showProgress })
```

业务后端先按所选文件的大小分配一个新的 HTTPS [tus 1.0](https://tus.io/protocols/resumable-upload) 上传资源，再把其专用地址交给此调用。H5 使用 Blob；内置 Expo 宿主只读取用户选择或本次下载的文件引用。本方法先按协议 HEAD 核对资源为空和总大小，默认每块 256 KiB，再用 PATCH 携带偏移发送；**仅在服务器返回准确的新偏移后**通知进度，不把读盘量或预估流速当作到达量。成功返回空字符串。会检查本地 EOF；内存不随文件总量增长。标准要求服务器原子核对偏移，避免重放同块。业务需设置 CORS 可读的 Upload-Offset、Upload-Length 与 Tus-Resumable 头。

微信官方请求不支持 PATCH，继续用默认 multipart 的原生进度；tus 调用会明确返回 `unsupported`。此模式不猜测原始文件身份，不向已有数据的资源追加，不跟重定向、不自动重发，也不支持自定义 multipart 字段或额外幂等键。客户端停止不撤销服务端已经确认的块；失败后由业务处理过期资源，重新上传时申请新的专用地址。未在手机上验收。

## 复验

根目录和 `qa/` 分别执行 `bun install --frozen-lockfile`。在根目录运行：

```sh
bun run typecheck
bun run test
bun test
node qa/native-file-local.mjs
node qa/native-write-local.mjs
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chromium node qa/file-transfer.mjs
```

`native-file-local.mjs` 从原生子入口跑本机 HTTPS + 真实临时磁盘，使用合成系统选择器和 65,553 字节夹具，覆盖取消、超时、重定向、截断响应及零上传/零写请求。它不打开真实系统对话框。另一个写入用例覆盖 65,553 字节上传、同键重试、冲突、取消、超大文件和跨会话伪引用，均不使用用户文件。

最后一项通过正式 CLI 创建隔离示例，从用户的 `sindremobile` 入口编译 H5/微信。Chromium 对只监听回环地址的临时 HTTPS 服务上传和下载无隐私的固定二进制，校对实际字节、字段、文件名和进度，并检查非 2xx、取消和超时。使用本机 OpenSSL 创建临时测试证书；不安装证书，不访问业务服务器。

需在重新打开应用后继续，请使用 [`download.resumable(url, {resumeKey})`](SYNC_RESUME_STREAM.md)。它从已确认块续传，与一次性 `http.download` 和 tus 上传分别处理。
