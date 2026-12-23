# 原生 HTTP：先支持受控读取

在 SindreMobile 的原生宿主（Expo **58.1.4**）中使用独立子入口，不需要 Taro：

```ts
import { request } from 'sindremobile/network/http'

const { data } = await request<{ title: string }>(endpoint)
const { status, headers } = await request(endpoint, { method: 'HEAD' })
```

- 原生仅提供 GET、HEAD、OPTIONS。使用已经在宿主里的命名 `expo/fetch`，不采用 React Native 全局 fetch；未安装 Expo、版本不一致、扩展加载失败或没有 AbortController，均不启动请求。
- 每次调用显式请求 `redirect: 'error'`、`credentials: 'omit'`。不发送正文，过滤常见方法覆盖头。取消和 10 秒默认超时沿用 `http.request`；可以传 `signal`，也可以在 `await` 前调用句柄的 `cancel()`。只有用户显式重试才开始第二次 SDK 调用。底层库对安全读取的连接级处理不在 SDK 的控制范围内。
- POST、PUT、PATCH 和 DELETE 一律在传输前报 `HttpRequestError('unsupported_method')`；快捷 `post()` 同样不发请求。Android 的 Expo Fetch 虽能关重定向，但内置 OkHttp 可按 `503 Retry-After: 0` 为可重复请求体重试，Expo 不提供按请求禁用这一行为的接口。不能为了凑功能启用未经保护的写入，也不能用 GET/POST 假装其他方法。后续原生写入需要已验证的一次性请求体或服务端幂等契约，另行实现。
- 根入口 `http.get()` 使用同一只读传输。原生缓存下载和显式文件选择见[文件传输](FILE_TRANSFER.md)；不借文件接口放开 HTTP 写入。微信小程序写入请看 [HTTP 请求](HTTP_REQUEST.md)。

## 复验与范围

`node --test tests/http-native.test.mjs` 检查宿主选择、方法、状态、取消/超时及不跟随重定向。 `node qa/native-http-local.mjs` 使用临时本机 HTTPS、Node 的匿名 socket fixture 和对等传输契约实测 307/308 重定向目标零请求、失败无 SDK 重试、取消/超时中止；不接受任何公网业务地址，不修改系统信任库。Node 的 loopback 数据和 Android/iOS Metro 打包不是手机请求实测，真机网络库行为与后台切换另验。

参考：[Expo Fetch 公共入口](https://docs.expo.dev/versions/latest/sdk/expo/#fetch-api)；[Expo Android NativeRequest](https://github.com/expo/expo/blob/main/packages/expo/android/src/main/java/expo/modules/fetch/NativeRequest.kt)；[Expo iOS NativeResponse](https://github.com/expo/expo/blob/main/packages/expo/ios/Expo/Fetch/NativeResponse.swift)；[OkHttp 重试与跟进实现](https://github.com/square/okhttp/blob/master/okhttp/src/commonJvmAndroid/kotlin/okhttp3/internal/http/RetryAndFollowUpInterceptor.kt)。部署时以锁定的 Expo 58.1.4 及打包结果为准。
