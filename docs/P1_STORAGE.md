# 本地存储

`storage` 保存界面偏好、小型缓存等非敏感 JSON；`secureStorage` 用于需要原生设备凭据库保护的小文本。两者不互相回退，不提供列举、全清、文件传输或云备份。需要显式普通缓存备份、文件内容处理与 SQLite，可查阅[文件数据与流式网络](FILE_DATA_STREAMS.md)。

```ts
import { storage, secureStorage } from 'sindremobile/storage'

await storage.set('theme', 'dark')
const theme = await storage.get<string>('theme')
if (theme.ok) applyTheme(theme.value ?? 'system')
await storage.remove('theme')

if (await secureStorage.isAvailable()) {
  const saved = await secureStorage.set('session', syntheticExampleValue)
  if (!saved.ok) keepSignInRequired()
}
```

常用方法都是异步的，写完再读请先 `await`。结果是 `Result<T>`（错误有 `reason` 与友好消息）。找不到键为成功的 `undefined`，不是 `null`、空字符串或错误。调用者泛型仅用于 TypeScript，不验证缓存里的业务字段。普通值用标准 JSON 序列化，拒绝常见无法无损表示的数据（循环引用、无穷值等）。安全值是原样字符串，键只允许英文字母、数字、点、下划线或连字符。平台可限制容量；安全存储仅用于小文本，较大原生负载可能失败。不要用普通存储保存凭据、患者数据或较大的模型文件。

## 平台与原生接入

| 环境 | 普通存储 | 安全存储 |
|---|---|---|
| H5 | [localStorage](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage) 按来源隔离；可能受浏览器策略限制 | **不支持**；不使用浏览器缓存、Web Crypto 或内存替代 |
| 微信小程序 | [小程序本地缓存](https://docs.taro.zone/docs/apis/storage/getStorage/)，调用应用自身的 wx 存储接口 | **不支持**；不会写入微信明文缓存 |
| Android / iOS | 可选 [AsyncStorage](https://docs.expo.dev/versions/v58.0.0/sdk/async-storage/) 适配 | 可选 [Expo SecureStore](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/)（Android Keystore 保护；iOS 使用设备 Keychain） |
| SSR / Node | 不持久化 | 不持久化 |

安卓/iOS 宿主按其 Expo SDK 安装所需模块（不用两者时不安装另一项），按官方说明配置原生模块并重建 App。只在原生启动代码中绑定一次；共享包、H5 和微信端不用额外安装。

```ts
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SecureStore from 'expo-secure-store'
import { setNativeStorageHosts } from 'sindremobile/storage'

setNativeStorageHosts({ keyValue: AsyncStorage, secureStore: SecureStore })
```

每次绑定替换整组，可只绑定一个模块；`setNativeStorageHosts()` 解除绑定而不清空数据。未安装／未绑定返回 `unavailable`。`isAvailable()` 只反映接口可用，不是读写成功保证。安全模块缺失时该操作应明确不可用，建议保留重新登录或应用自己的安全会话流程，不把秘密放入普通缓存。

- iOS 使用设备解锁才可访问且不跨设备迁移的 Keychain 属性。卸载重装后的保留行为因系统／配置而异，不保证凭据一定随卸载删除；注销时应主动移除自己的键并使服务端会话失效。
- Android 依照 Expo 官方说明配置 Auto Backup（包括自定义备份规则时排除 SecureStore）。平台恢复、卸载或存储被清理后不承诺恢复凭据。
- 本接口不触发生物验证、权限弹窗、网络、密码获取或同步。密钥/键名/原始宿主错误不写日志。

## 验收

`bun run typecheck && bun run test && bun test` 验证用量、错误、按键隔离及原生适配，使用合成记录。运行 `cd qa && bun install --frozen-lockfile && node storage.mjs` 真实编译微信/H5 的使用方并在临时 Chromium 上验证刷新持久化、独立会话隔离、删除单项和不安全平台不写秘密；`--build-only` 仅编译。微信开发者工具和 Android/iOS 真机的存储持久性、备份策略、锁屏及应用卸载行为待验，不以模拟替代。
