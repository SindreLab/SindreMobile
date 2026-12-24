# 可直接调用的应用基础

| 入口 | 简明调用 | 边界 |
| --- | --- | --- |
| 状态 | `const s=createState(1); s.set(n=>n+1); s.get()` | 即时内存状态；React 用 `useStore(s)`，SSR/多账号分别建实例。不自动持久化。 |
| 路由 | `await router.push("home"); await router.back()` | 内置 home；先 `router.register("detail","/pages/detail/index")` 再跳转。默认是应用内屏幕栈，普通组件可用 `RouteHost` 渲染；非系统深链。 |
| 多语言 | `i18n.add("zh",{hello:"你好 {name}"}); i18n.t("hello",{name:"林"})` | 按区域→主语言→指定默认降级，缺词返回 key。复数/日期/数值使用系统 Intl，不联网、不改账户语言。 |
| 日志 | `logger.info("app.ready",{durationMs:20})` | 仅保留登记的事件及数字，未知代码变为 app.unknown；默认内存环、无网络、无个人字段/崩溃栈。 |
| 错误 | `const off=app.onError(report=>...); app.getCrashReport(); off()` | 另有 `AppErrorBoundary` 和 `app.report("reported")`。H5/微信在可解绑的前台宿主订阅 JavaScript 错误；原生 UI 依靠 React 错误边界或业务显式报告。 |

从 `sindremobile` 导入普通入口；只按需导入可选用 `sindremobile/app`、`/app/router`、`/app/diagnostics`、`/state`、`/state/react`、`/i18n`。多个应用并存时使用 createState/createI18n/createRouter/createLogger/createAppErrors 独立创建。通知错误、查询状态、选择语言均不自动持久化。

现有的 Taro 页面可把 `taroNavigation(Taro)` 作为 `createRouter(routes,initial,host)` 第三个参数；Expo 应用可把自己的 `expoNavigation(existingRouter)` 传入。两者委托官方导航器，库不增加另一份导航依赖；正式系统页仍须已在宿主注册。本接口只追踪经它成功提交的跳转，其他来源发起的深链或系统后退以宿主为准，勿把本地栈当成 OS 完整历史。

`app.getCrashReport()` 只含最近的错误类别、事件和时间；默认不写盘、无法在进程被 OS 杀掉后恢复。若需保留，可在 `createAppErrors({save:...})` 选择应用自己的合规存储。不会吞掉平台异常或上传用户输入；原生 ANR、系统终止和崩溃符号化需另接官方宿主服务。真实设备和原生崩溃采集尚未验收。

工具模板用同一套 API 完成两页切换、计算历史、语言切换、异常边界和最小事件日志。没有 Intl 的宿主能继续展示：复数选 other，数字/日期返回中性文本或 ISO 时间，而不是捏造本地化。词典或语言有变可订阅 `i18n.getVersion()`。

[实测与截图](../templates/capabilities/evidence/README.md)；[React 错误边界实际渲染重试](../templates/capabilities/evidence/browser-security.json)。低内存 Runner 可显式 `SINDRE_BUILD_LOW_MEMORY=1 node cli/index.mjs build h5`（或 weapp），改用现有 Taro 的 esbuild 压缩，不会给包增加依赖。
