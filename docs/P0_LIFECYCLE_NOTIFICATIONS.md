# 应用生命周期与本地通知

业务通过公共入口拿状态、在恢复时刷新数据，或在明确的用户操作后提交一条**立即**通知。`show()` 不是闹钟、定时调度或远程推送。需要定时触发时，使用[系统服务](SYSTEM_SERVICES.md)中的 `notification.schedule()` 或 `alarm.set()`。返回值遵循 `Result<T>`。

## 应用何时真正恢复？

```ts
import { lifecycle } from 'sindremobile/app/lifecycle'

const initial = lifecycle.getState()
const sub = lifecycle.onChange(({ state, resumed }) => {
  if (resumed) reloadVisibleList()  // 首次显示不等于从后台恢复
})
// 所在页面/组件销毁时调用；重复退订无害
if (sub.ok) sub.value()
```

也可传 `{ signal }`（具备 AbortController 的宿主）；监听只上报实际变化，不补发“当前”状态。状态为 `foreground | background | inactive | unknown`。只有同一订阅观察到后台并且再次进入前台时，`resumed` 才是 `true`。进程被杀后新建订阅，没有凭据声称“恢复”。

| 平台 | 事件来源 | 需要注意 |
|---|---|---|
| H5 | [Document.visibilitychange](https://developer.mozilla.org/en-US/docs/Web/API/Document/visibilitychange_event) | 窗口失焦或弹出菜单不是进入后台。页面重新加载不是恢复旧页面。 |
| 微信小程序 | [应用级 onAppShow/onAppHide](https://developers.weixin.qq.com/miniprogram/dev/api/base/app/app-event/wx.onAppShow.html) | 需要对应 off API；不能用页面切换代替应用切换。无订阅或尚未收到事件时没有同步快照，`getState()` 返回 `unknown`；有活跃订阅时读取最近状态。 |
| 原生 | [React Native AppState](https://reactnative.dev/docs/appstate) | iOS 的短暂 `inactive` 不当后台；初始化返回 null 时为 `unknown`。需 RN 宿主、Metro 原生解析。 |
| SSR / 无接口 | 不注册 | 返回 `unsupported`，不会虚构状态。 |

## 发出本地通知

```ts
import { notification } from 'sindremobile/system/notification'

const sent = await notification.show('导出完成', { body: '可以查看文件了。' })
if (!sent.ok) showInlineHint(sent.message)
```

- **H5**：需要安全上下文、且权限已授予。优先使用当前作用域已激活的 [Service Worker](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerRegistration/showNotification)，没有则尝试浏览器支持的页面通知。不会替业务注册 worker、等一个未注册的 worker 或请求权限。
- **微信小程序**：不支持本地系统通知，返回 `unsupported`。不会私自订阅消息，也不把普通 Toast 冒充系统通知。
- **Android/iOS（可选 Expo 适配）**：应用安装与其 Expo SDK 匹配的 [expo-notifications](https://docs.expo.dev/versions/latest/sdk/notifications/)，配置允许的本地展示行为后在启动阶段绑定。共享包、H5 和微信端不安装 Expo 依赖。

```ts
// 仅在原生宿主中
import * as notifications from 'expo-notifications'
import { setExpoNotificationHost } from 'sindremobile/system/notification'

setExpoNotificationHost(notifications, { channelId: 'updates' })
// 仅填宿主已经创建的 Android 渠道。无需指定渠道时可省略第二个参数。
// 测试/卸载宿主绑定：setExpoNotificationHost(undefined)
```

每次调用都检查宿主当前权限；已拒绝返回 `permission_denied`，还未授权返回 `unavailable`。iOS 的临时或安静授权可提交，但不承诺显示横幅。只有业务明确需要时才由宿主引导授权。成功仅表示系统 API 接收：勿扰、系统设置、Android 渠道及 iOS 前台策略均可能阻止可见提示。本接口不接入远程推送、令牌或后台保活。定时通知与系统闹钟是独立入口，不替换 `show()` 的即时语义。

## 如何验证

- `bun run typecheck && bun run test && bun test`：标准事件桩验证微信、RN 的恢复判别和退订；通知的成功路径仅向**合成接收器**发送，验证权限撤销、拒绝、不重复发送和错误分支。
- `cd qa && bun install --frozen-lockfile && node lifecycle-notifications.mjs`：创建一次性消费者，用公共入口构建微信和 H5。真实 Chromium 只测试**拒绝**权限；通过页面导航检查真实可见性变化。若浏览器使用 BFCache，还核验旧页的恢复事件；重新加载单独标明。`--build-only` 可只编译两端，不算浏览器验收。
- 微信开发者工具、Android/iOS 真机切前后台，以及系统通知栏可见性、渠道配置、系统策略和权限弹窗，仍需在测试设备上分别验收。通过接口测试不能代替这些真机结果。
