# 选择、上传和下载文件

从用户点击开始。选择文件不会上传；只有调用 `http.upload` 才发送。网络 API 需要可信的完整 HTTPS 地址。

```ts
import { file, http } from 'sindremobile'

const picked = await file.pick()
if (picked.ok) {
  const responseText = await http.upload(uploadURL, { file: picked.value })
}
const downloaded = await http.download(downloadURL)
```

- `file.pick()` 选择一个文件。取消返回 `{ ok: false, reason: 'cancelled' }`；权限拒绝、设备不可用和不支持分别说明。请直接在点击回调里调用，不要启动后自动弹窗。
- `http.upload(url, { file, field?, form?, timeout?, signal?, onProgress? })` 发送 multipart POST。默认字段名 `file`，`form` 可加普通文本字段，成功返回原始响应文本（服务端若返回 JSON，由调用方按约定解析）。不自动重试 POST。字段名由服务端确定；微信不承诺将原文件名作为远端文件名。
- `http.download(url, { timeout?, signal?, onProgress? })` 发 GET，2xx 后得到 `MobileFile`。H5 为内存 `blob`，微信为临时 `path`；都可原样传给 `http.upload`。不创建永久文件、不自动保存到用户下载目录，P0 不支持分片或断点续传。
- 两个传输均可直接 await，或用 `const task = http.download(url); task.cancel()`。不要求小程序有全局 AbortController。默认超时 60 秒，单位毫秒。加载进度 `{ loaded, total?, percent? }` 来自平台实际传输的字节（上传可含 multipart 开销）。未给总大小就不报百分比；进度 100 不代表服务端成功。
- 非 2xx 抛 `HttpError`（`status`），超时/取消/平台缺失等抛 `TransferError`（`reason`）。两者从根入口按需导入；`sindremobile/storage/file` 与 `sindremobile/network/transfer` 也可单独导入。
- SDK 不记录文件名、路径、URL、正文或访问凭证；不自动添加 Token。浏览器遵循 CORS 与同源 cookie 策略，不启用跨源凭据；微信按应用的合法域名、HTTPS 和平台文件体积要求工作。临时文件请勿跨会话当作永久文件。

| 环境 | 文件选择 | 上传 / 下载 | 验收边界 |
| --- | --- | --- | --- |
| H5 | 浏览器原生单文件选择；旧 WebView 不支持取消事件时明确返回不支持 | XHR/FormData + Blob，含进度、取消、超时 | 本机 HTTPS + Chromium 消费端验证；不是 iOS/Android 原生 |
| 微信小程序 | `chooseMessageFile`，仅可选微信会话文件，不是系统任意目录 | Taro 的 `uploadFile`、`downloadFile` 与临时路径 | 消费页面编译；适配契约用可控任务验证，账号、合法域名、手机授权与实网仍待真机 |
| Android / iOS 原生 | `sindremobile/storage/file` 不需 Taro；`pick()` 返回 `unsupported` | `sindremobile/network/transfer` 不需 Taro；上传/下载返回 `TransferError(unsupported)`，未接原生插件 | 已验两处 `.native` 入口导入不加载 Taro、无网络/文件操作；宿主 Metro、真机选择和传输单独验收 |

## 复验

根目录和 `qa/` 分别执行 `bun install --frozen-lockfile`。在根目录运行：

```sh
bun run typecheck
bun run test
bun test
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chromium node qa/file-transfer.mjs
```

最后一项通过正式 CLI 创建隔离示例，从用户的 `sindremobile` 入口编译 H5/微信。Chromium 对只监听回环地址的临时 HTTPS 服务上传和下载无隐私的固定二进制，校对实际字节、字段、文件名和进度，并检查非 2xx、取消和超时。使用本机 OpenSSL 创建临时测试证书；不安装证书，不访问业务服务器。
