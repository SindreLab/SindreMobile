# 系统服务

倒计时、预约本地通知、系统管理的闹钟是三种能力。倒计时适合显示剩余时间；提醒用户时显式选择后两种。应用不在后台运行忙循环，不申请查询整机应用，不读取未选的联系人以证明功能可用。

## 常见操作

```ts
import { timer, notification, alarm, calendar, contacts, apps } from 'sindremobile'

// 显示倒计时；页面销毁时退订。进程退出前可保存 snapshot，回来用 timer.restore(snapshot)。
const countdown = timer.countdown(90)
const off = countdown.subscribe(ms => updateLabel(Math.ceil(ms / 1000)))
// 页面销毁：off()；手动停止：countdown.stop()。

// 以下分别由相应按钮调用，不要在页面加载时连续请求授权。
const scheduled = await notification.schedule({ title: '会议提醒', at: Date.now() + 5 * 60_000 })
const wake = await alarm.set({ hour: 7, minute: 30, weekdays: [2, 3, 4, 5, 6] }, { title: '工作日起床' })
if (wake.ok) showReminderRow(wake.value.id, wake.value.mode)
else showNotice(wake.message) // 让人决定是否改用普通通知，不静默替换
const event = await calendar.add({ title: '例会', start: startMs, end: endMs })
const picked = await contacts.pick()
const added = await contacts.add({ name: '示例联系人', phone: '01012345678' })
const page = await contacts.getAll({ offset: 0, limit: 20 }) // 默认只读取姓名，不返回电话
```

- `getAll()`、`cancel(id)` 分别在 `notification` 与 `alarm` 上调用。只列出本 SDK 对应类别在系统中仍存在的预约。多个工作日是一组；取消不会影响宿主的其他预约。
- 单次用 `Date` 或毫秒时间戳。在提交时必须是未来时间。重复用 `hour`、`minute`、可选 `weekdays`（1=周日、7=周六）和 `timeZone`。未指定使用设备本地时区。iOS **普通通知**可使用 IANA 时区；Android 重复触发和 iOS **AlarmKit** 仅接受当地时区。需要固定跨时区时传已换算好的单次时间即可。
- `notification.show()` 仍是即时通知，不等于将来可送达。`timer.start(seconds)` 是 `countdown` 的同义入口，不表示系统已设闹钟。倒计时通过绝对截止时间恢复，系统改时钟时显示跟随新时间。
- `calendar.add` 打开系统编辑器，结果可能是 `presented`（编辑器已交给用户，没有保存回执）或 `saved`。取消、拒绝、无支持能力不会当作已保存。联系人读取结果含 `access`：`all / limited / unknown`。
- `contacts.pick()` 只返回系统选择的一条；网页仅限浏览器支持 Contact Picker 的前台安全上下文。`contacts.getAll({includePhones:true,...})` 才读取获准联系人对应的电话；仅在业务确实需要时调用，不把系统“有限访问”当作全部。

## 原生宿主一次绑定

在 Android/iOS 的入口文件加载项目已经选装的官方模块，把需要的对象传入。核心包不会因为导入这些 API 而要求 H5 或微信安装原生依赖。

```ts
import * as Notifications from 'expo-notifications'
import * as Calendar from 'expo-calendar'
import * as Contacts from 'expo-contacts'
import * as TaskManager from 'expo-task-manager'
import * as BackgroundTask from 'expo-background-task'
import * as Application from 'expo-application'
import DeviceServices from 'sindremobile-peripherals' // 本仓 native/peripherals，随原生应用编译
import { setNativeSystemHosts } from 'sindremobile/system/setup'

setNativeSystemHosts({
  notifications: Notifications, calendar: Calendar, contacts: Contacts,
  taskManager: TaskManager, backgroundTask: BackgroundTask, application: Application,
  device: DeviceServices, channelId: 'reminders',
})
```

- 选装依赖用应用自身 SDK 的 `npx expo install`，仅传需要的模块。`native/peripherals` 是本仓随包提供的选装 Expo 模块，按 [设备外设](DEVICE_CONTROLS.md) 安装后重新编译开发构建；Expo Go 不会动态添加它。只有日历/联系人需求时无须装后台任务等模块。
- Android 在用户允许通知后创建已声明的 notification channel（示例 `reminders`）；Android 13+ 可先配置渠道再请求通知权限。精确闹钟需要用户授予系统“闹钟和提醒”权限，宿主遵守 Android/应用商店政策声明 `SCHEDULE_EXACT_ALARM`，并向用户解释用途。未获准不调度，不使用绕过或普通通知替代。`delivery:'alarmClock'` 是系统精确调度，由宿主应用的通知渠道/声音设置展示，不是写入设备自带时钟 App。
- iOS 26+、使用含 AlarmKit 的 Xcode SDK、宿主 `Info.plist` 配置 `NSAlarmKitUsageDescription` 并获用户授权，才使用系统 AlarmKit；只调用预约、不添加倒计时 Live Activity。低版本未支持闹钟时，普通通知仍为独立选项。系统可能因用户操作、数量上限、电池或通知设置而拒绝或改变实际表现。普通通知不能承诺响铃。
- 按需配置官方日历/联系人插件和用途说明（例如 iOS 的日历仅写入说明、通讯录读取说明），不要在初始化时请求授权。Android 新建日历项通过 `ACTION_INSERT` 交给系统日历编辑器，不要求读整本日历。iOS 原生编辑流程使用默认日历的官方编辑接口，申请写入所需权限；旧系统遵循其授权模型。
- 原生后台任务安装 `expo-background-task` 和 `expo-task-manager`，启用官方配置插件并按 SDK 要求配置 iOS Background Modes / permitted identifiers，之后重新编译。系统控制唤醒时机；不能当作精确执行器或常驻服务。

## 后台维护任务

```ts
import { background } from 'sindremobile/system/background'

// 在原生入口顶层定义（包括系统重新启动进程时），不要只放在某个页面。
const definition = background.define('refreshCache', async () => { await refreshAllowedData() })
// 用户选择开启自动刷新后：
const registered = await background.schedule('refreshCache', { minimumMinutes: 30 })
if (!registered.ok) showNotice(registered.message)
// 关闭时：await background.cancel('refreshCache')
```

重复定义不覆盖已登记代码。最短间隔 15 分钟；登记成功只表示 OS 接受，不保证某时刻运行。微信/H5 不使用前台 JS 定时器冒充持久后台能力。

## 应用管理

```ts
import { apps } from 'sindremobile/system/apps'
apps.configure({ targets: [
  { id: 'reader', name: '示例阅读器', androidPackage: 'org.example.reader',
    iosScheme: 'example-reader', webURL: 'https://example.org/reader' },
] })
const found = await apps.find('阅读器')   // 在业务配置中搜索，不读取用户的应用列表
const status = await apps.isInstalled('reader') // visible | not_installed | unknown
const opened = await apps.open('reader')        // 用户点击后交给系统，不假设对方程序执行了任务
```

- `apps.getInfo(id)` 返回目标与可见性；`getInstalled()` 仅返回已声明并可见的目标，另列 `unknown`，不枚举整机。Android 11+ 需要在应用 manifest 的 `<queries>` 中声明确实需要的包，iOS 须在 `LSApplicationQueriesSchemes` 声明允许查询的 scheme；系统把两者隐藏时，不误报“未安装”。
- `apps.openSettings()` 打开自身设置；Android 支持已声明目标的设置。`openURL(httpsURL)`、`openStore(id)` 使用业务配置的 HTTPS 链接。`share(text)` 复用系统分享；返回 `presented` 不代表已安装、已分享成功或收件人已阅读。
- `getVersion()` 原生读本应用版本，微信读本小程序版本，网页可通过 `configure({version,...})` 提供。`checkUpdate()` 需要宿主显式注入并启用官方 `expo-updates`；只检查宿主运行时更新，不自动下载或重启，也不声称能查商店版本。
- Android `install(contentUri)` 仅让系统处理选择器提供的本地 APK，不下载 APK、不切换系统开关；仅限政策允许且应用已取得相应安装资格。`uninstall(id)` 仅提交针对已声明目标的系统确认页。两者都不返回“已安装/已卸载”。iOS 不支持任意安装卸载；微信只允许导航去已配置 AppID 的小程序，网页只导航到 HTTPS 入口。

## 平台和证据

| 能力 | Android 开发构建 | iOS 开发构建 | H5 / 微信 |
|---|---|---|---|
| `timer` | 前台与恢复快照 | 同左 | 同左 |
| 预约本地通知 | Expo Notifications | Expo Notifications | 不冒充系统预约 |
| 精确闹钟 | 获权限后 AlarmManager 的 alarmClock 投递 | iOS 26+ AlarmKit | 不支持 |
| 日历、通讯录 | 系统日历表单、Expo Contacts | Expo Calendar / Contacts | H5 指定联系人选择；微信日历与单联系人入口 |
| 后台任务 | 系统调度；不精确定时 | 系统调度；不精确定时 | 不支持持久调度 |
| 应用管理 | 声明包、系统 Intent | 声明 scheme、系统外链 | 已声明 HTTPS / 小程序跳转，不查询整机 |

`node --test tests/system-services.test.mjs` 是开发者契约测试，包含 Android/iOS **合成**宿主。真实接口覆盖及操作系统效果不能由这些测试推导。集中验收请分别在授权真机检查：拒绝/撤权，跨前后台/重启/时区，真实响铃和取消，日历取消与保存，联系人有限授权，系统后台调度及目标应用不可见。测试账户与示例数据应为合成数据，不将真实通讯录写入日志。

官方参考：[Expo Notifications](https://docs.expo.dev/versions/latest/sdk/notifications/) · [Apple AlarmKit](https://developer.apple.com/documentation/alarmkit) · [Expo Calendar](https://docs.expo.dev/versions/latest/sdk/calendar/) · [Expo Contacts](https://docs.expo.dev/versions/latest/sdk/contacts/) · [Expo BackgroundTask](https://docs.expo.dev/versions/latest/sdk/background-task/) · [Android 应用可见性](https://developer.android.com/training/package-visibility)。
