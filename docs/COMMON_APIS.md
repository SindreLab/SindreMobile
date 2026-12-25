# 高频场景 API 规划

目标：面向人的任务，一行调用完成常见操作，自动处理必要权限、初始化、清理、平台适配、取消和错误反馈。除[无线与授权 P0 切片](WIRELESS.md)、[前台定位与系统动作](LOCATION_SYSTEM.md)、[系统配对、生物认证与 NFC 读取](HARDWARE_ACTIONS.md)、[传感器、设备控制及外设](DEVICE_CONTROLS.md)、[定时通知、闹钟、日历、通讯录、后台任务与应用管理](SYSTEM_SERVICES.md)及已有的项目手记/连接状态外，以下为拟议 API；已接入不代表真机或本阶段全部验收。

| 场景 | API |
|---|---|
| [二维码/条码](CAMERA.md) | camera.scanQRCode(), camera.scanBarcode() |
| [拍照/录像](CAMERA.md) | camera.takePhoto(), camera.recordVideo() |
| [相册](CAMERA.md) | image.pick() |
| Wi-Fi | wifi.getConnected(), wifi.isConnected(ssid), wifi.connect(ssid, password), wifi.openSettings() |
| 蓝牙 | bluetooth.scan(), [bluetooth.pair(deviceId)](HARDWARE_ACTIONS.md), bluetooth.connect(deviceId), bluetooth.disconnect(deviceId), bluetooth.read(options), bluetooth.write(options), bluetooth.subscribe(options) |
| 定位 | [location.get()](LOCATION_SYSTEM.md) |
| 生物认证 | [biometric.verify()](HARDWARE_ACTIONS.md) |
| NFC | [nfc.read()](HARDWARE_ACTIONS.md) |
| 音频 | audio.record(), audio.play(url) |
| 系统 | [phone.call(number)、share.text(text)、share.file(file)、clipboard.copy(text)](LOCATION_SYSTEM.md) |

## 完整任务封装
二维码扫描默认打开精致扫描页面，支持取消、权限提示、识别后返回并释放资源；按需支持相册识别、闪光灯、连续扫描。Wi-Fi 检查区分已连接、未连接、无法读取及权限不足，不得将未知当作未连接。连接时遵守平台授权及系统确认；无法主动开启 Wi-Fi 时提供设置引导（仅平台允许时）。蓝牙提供设备选择、搜索、连接、服务发现、读写和通知订阅；BLE 连接不等同于系统配对，pair 仅在平台支持时执行，不能伪造成功。支持可选过滤、超时、取消和资源释放。默认 UI 使用统一主题和警告组件，不要求业务自行拼接流程。

## 三端限制
Android、iOS、微信小程序分别验证。iOS 和小程序可能限制 SSID 读取、Wi-Fi 开关/连接、系统蓝牙配对及设置跳转。平台缺失可选能力仍须编译；运行时返回明确不可用状态并统一警告，不能绕过系统权限。密码及设备敏感信息不得进入日志。

## 验收
P0 优先验证扫码、Wi-Fi 检测、BLE 搜索连接及权限拒绝/不支持路径；P1 提供单行调用、默认精致交互、三端兼容矩阵和真实设备测试。其他高级功能按需求推进。

## 扩展硬件与录音场景
[触觉、电量、亮度、手电筒、USB 和红外的平台支持与调用示例](DEVICE_CONTROLS.md)。已接入不等于真机验收；没有通用红外接收器时不返回模拟信号。

- audio.record()/stopRecording()/play(path)/getVolumeLevel()：录音默认提供精致录音界面、时长、波形、暂停、继续、取消及保存；支持可选无界面模式。环境音量为相对电平，未经校准不得声称为准确声压级。
- infrared.isSupported()/send(signal)/receive()：分别检测红外发射和接收能力；消费级手机通常不具备通用红外接收接口，iOS/小程序不得假设支持。外部红外设备可通过 BLE/USB 等适配。红外遥控、热成像和深度感知是不同能力。
- flashlight.on()/off()；[sensor.getAcceleration()/getGyroscope()/getCompass()/getLight()/getProximity()/getPressure()/getSteps()](HARDWARE_ACTIONS.md#传感器读一次或持续订阅)；device.getBattery()；screen.setBrightness(value)；usb.scan()/connect(deviceId)。持续传感器采样提供可取消订阅，自动释放资源。
- 扩展考察振动、屏幕方向、距离、温湿度、磁场、深度相机、LiDAR、UWB、外部串口及医疗设备 SDK；按硬件与系统开放能力验证，不默认宣称支持。
- 录音列入高频 P0 验证、P1 交付；红外及特殊硬件按真实设备需求验证，缺失能力仍可编译，运行时统一警告。权限拒绝、设备缺失、取消和执行失败必须区分。

## 系统服务与跨平台生命周期
已实现的 API、调用示例和支持范围见[系统服务](SYSTEM_SERVICES.md)及[生命周期与立即本地通知](P0_LIFECYCLE_NOTIFICATIONS.md)。Android、iPhone 和微信真机仍待集中验收；不把前台计时或网页通知当作系统闹钟。

- alarm.set(time, options)/cancel(id)/getAll()：应用管理的闹钟，支持重复、时区、取消及能力报告；区分系统闹钟、精确后台提醒、普通通知和前台计时，不能将通知冒充闹钟。
- timer.countdown(seconds)/start()；notification.schedule(options)/show(message)；calendar.add(event)；contacts.getAll()/add(contact)；background.schedule(task)；screen.keepAwake()；share.text(text)；apps.openSettings()；network.getStatus()；apps.getVersion()/checkUpdate()。
- Android 精确闹钟、后台执行及通知受系统版本、权限和电池策略限制；iOS 按系统版本验证 AlarmKit、通知及后台能力；微信小程序不假设具有系统闹钟或持续后台执行能力。替代方案须明确说明可靠性和行为差异，未经用户授权不得擅自订阅消息。
- 计时器基于目标时间恢复显示，不依赖后台 JS 持续运行。测试前后台切换、进程退出、重启、时区变化、权限撤销、重复提醒与取消；无法保证触发时明确警告，不伪造成功。

## 辅助自动化与主动授权引导

`accessibility.getStatus()` 获取平台能公开报告的辅助偏好；`accessibility.openSettings()` 从用户点击打开 Android 的系统无障碍设置，实际返回后复查。两者都不是读取系统窗口或自动开启辅助服务。
[已接入的权限批量、设置确认及应用内辅助接口与明确限制](PERMISSIONS_AUTOMATION.md)。Android 系统级辅助服务是单独待评估能力，不属于通用应用默认入口。
automation.tap/doubleTap/longPress/swipe/scroll/back/home/screenshot/find/tapText/input/openApp/isEnabled/enable：区分应用内部操作与系统级辅助操作。Android 在用户明确开启辅助服务且符合系统及分发政策时适配；iOS 和微信小程序不假设支持跨应用自动化。截图等能力独立检查授权。自动化须由用户明确授权和控制，提供可见运行状态、停止机制，不自动点击系统授权确认、不绕过安全限制。
permission.request(name)/ensure(name)/getStatus(name)/openSettings(name)/requestAll(names)：默认检查能力与授权状态，优先调用系统授权弹窗；需要手动开启时解释用途并提供直达对应设置的按钮，无法直达则打开应用设置或提供操作指引。返回应用时自动重新检测，授权成功后在适当情况下恢复原操作；拒绝或取消不循环弹窗。区分未授权、永久拒绝、系统限制、设备缺失。只请求当前任务必要权限，不擅自开启权限。

## 本地存储

[普通键值与安全存储](P1_STORAGE.md)：适用于偏好、小型缓存和可选原生凭据库。[文件、SQLite 绑定、备份及流式网络](FILE_DATA_STREAMS.md) 记录已实现的选配入口及平台边界。

## 综合能力扩展（候选 API）
- 应用基础：state.set、router.push、app.onError、logger.info、i18n.setLanguage、theme.set、app.checkUpdate/getCrashReport/openLink/openApp。
- 文件数据：file.pick/read/zip/unzip/preview、pdf.open、db.query、secureStorage.set、storage.backup/restore、sync.start、download.resume。
- 图像智能：[OCR、文档扫描、背景移除](AI_OPTIONAL_TASKS.md) 与已选配视觉任务；[图片裁剪、压缩、标注和通用二维码](IMAGE_TOOLS.md) 已接统一入口；[screen.record](SCREEN_RECORDING.md) 提供 Android 10+ 显式选装的本地无声录屏；默认不装，iOS/微信/H5 明确降级，实体机另验。
- 语音 AI：speech.recognize/synthesize、audio.denoise、ai.chat/stream/infer 见 [选配任务](AI_OPTIONAL_TASKS.md)；本地视觉与模型下载见 [AI_TASKS](AI_TASKS.md)。其他候选调用不作为已实现声明。
- 设备互联：lan.scan/discover/sendFile、network.check、tcp.connect、udp.send、mqtt.connect、bluetooth.write、serial.connect、server.start、p2p.connect、remote.connect；后期评估 SindreLink 集成。
- 系统集成：widget、overlay、pip、shortcut、share、intent、keyboard、display、cast、printer、health、map、payment、purchase。按平台授权、政策及设备能力验证，不承诺全部支持。
- 完整业务组件：登录注册、扫码配网与设备连接、文件管理、AI 对话、设置中心、设备监控；默认精致主题、完整交互状态、单行或极简调用。
- 统一基础设施：生命周期、资源释放、任务取消/超时/进度/重试、权限、兼容性、性能、安全存储、视觉回归、硬件模拟、原生 SDK 插件。模拟结果必须标识，不替代真机验收。以上名称为候选，避免重复接口和依赖。

端侧 AI 优先采用 MediaPipe Tasks，统一单次识别、实时跟踪、可视化组件与自动模型管理；具体 API、平台适配、性能及验收规范以 [AI.md](AI.md) 为准。先验证原生桥接与三端降级，再按需实现，LiteRT/LiteRT-LM 后续扩展。

设备互联以中国大陆可用、离线优先、通用标准、简单稳定为原则；局域网文件传输、近距离分享、聊天为核心验收场景。优先标准局域网通信及 LocalSend 兼容，Google Nearby Connections 仅可选，跨网复用 SindreLink；禁止核心功能依赖 GMS 或境外服务。统一 API、组件、平台降级及验收详见 [CONNECT.md](CONNECT.md)。

应用管理与安全：支持平台允许的应用查询、跳转、分享、安装引导、自身应用锁、生物识别、安全存储及文件加密；系统权限不可绕过，能力不足统一提示且不影响编译。复用已有模块，详细 API 与验收见 [APP_SECURITY.md](APP_SECURITY.md)。

地图与定位优先中国大陆可用的系统定位及高德地图可选适配，支持外部地图启动、导航、地点搜索、位置选择、坐标系管理和权限引导；多端受限时统一警告。详见 [MAP_LOCATION.md](MAP_LOCATION.md)。

通用会员系统作为独立可选能力，提供认证、用户中心、会员权益、支付订阅及产品级组件；服务端负责真实权益和支付校验，遵守平台支付政策，国内可用且不引入无关依赖。详细 API、架构与验收见 [MEMBERSHIP.md](MEMBERSHIP.md)。

通用能力优先于垂直业务：核心库只沉淀可自由组合的基础能力和跨行业业务组件；商城等常见应用通过可编辑源码模板提供，不建立独立 Commerce 大模块，不内置垂直业务规则。模板按需生成，不增加核心运行时依赖。详见 [APP_TEMPLATES.md](APP_TEMPLATES.md)。

`state.set`、`router.push`、`i18n.setLanguage`、`logger.info` 和 `app.onError/getCrashReport` 的实际入口与边界见 [应用基础](APP_FOUNDATION.md)；其余候选能力不能按同一注释宣称已通过设备验收。

[统一录音与播放](MEDIA_CONTROLS.md) · [媒体编辑](MEDIA_EDITING.md) · [本地实时相机](MEDIA_LIVE.md) · [局域网配对和聊天](NEARBY_CHAT.md) · [图形测量与编辑](graphics.md) · [主题和交互](UI.md) · [图片和通用二维码](IMAGE_TOOLS.md) · [断点续传、同步和流式网络](SYNC_RESUME_STREAM.md)
