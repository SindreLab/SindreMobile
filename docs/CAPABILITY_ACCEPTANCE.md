# 哪些能用，哪些还没验过？

本页针对[原始文档清单及历史 CI](INTEGRATION_STATUS.md)的同一批 29 份文件。本轮在[已合并的 #31](https://github.com/SindreLab/SindreMobile/pull/31)之上集中补实现；候选源码、安装包、真实设备通过是不同的状态。下表的“入口”是可以追到的源码；“待验”是仍然缺的证据，**不是该平台已通过**。没有把 29 个文件当成 29 个功能算百分比。

## 看结论前，先区分四件事

- **#31 之后已补的源码**：HTTP 下载可以跨重启恢复；当面配对通话支持音频、视频与共享画面；STL 支持局部雕刻及可选实体布尔。这不等于进程退出后仍运行、手机 VPN 或任意拓扑修复。详见下表。
- **平台有意不同**：微信的扫码组件并不是 MediaPipe；iOS 不提供任意应用枚举，Android 录屏需每次系统确认。无等价接口时返回不支持，不以演示桩、OCR、隐式公网服务或 app 自身截图冒充。
- **明确列为后期/按需**：UWB、LiDAR、专业设备 SDK、LiteRT-LM、Google Nearby 和 SindreLink 移动数据面是评估项。音视频通信、录屏、网格编辑已补有明确范围的实现，不能替代这些评估项。
- **代码已有、证据仍缺**：真机手势/权限、微信生产 AppID、第三方真实账号/地图、官方 LocalSend 首次配对、授权语音权重与设备速度不能由构建、模拟器或者合成回执证明。用户只授权合并源码，当前不发布。

## 本轮能直接用什么？

| 用户目标 | 源码与调用指南 | 仍不能据此声称 |
|---|---|---|
| 大文件关闭应用后继续 | [带 `resumeKey` 的 HTTP 下载](SYNC_RESUME_STREAM.md)。应用重开并重新调用，校验已提交的分块；业务同步依据服务确认的变更 ID。 | 后台常驻、自动续此前的 LocalSend 传输或任意服务器可续传 |
| STL 局部雕刻、实体布尔 | [网格编辑](graphics.md)；局部修改工作副本，实体布尔按需使用 Manifold。 | 所有破损模型都能作布尔，或有真实牙模在实体设备上的帧率 |
| 当面语音、视频及共享画面 | [双方同意后开始](NEARBY_CALL.md)，H5/原生使用已登记的 WebRTC 宿主。 | 移动 VPN；微信默认本地音视频通话；iOS 默认具有发送屏幕的扩展 |
| Android 系统录屏与硬件 | [选装录屏](SCREEN_RECORDING.md)每次经系统确认、有持续通知与停止；[外设](DEVICE_CONTROLS.md)可单独被 starter 打包。 | 进入无障碍设置就是跨应用自动化，或 SDK 编译等同实体录制验证 |
| 本地账户资料与可选收银 | [文件保险箱](APP_SECURITY.md)、[服务端确认的会员与渠道](MEMBERSHIP.md)。 | 沙箱账单是生产扣费或商店收据，或没有支持模块的设备可使用原生密钥 |
| 扫码、模型缓存、摄像头实时预览 | [微信可见连续扫码](CAMERA.md)、[微信模型缓存](AI_TASKS.md)、[可见实时预览](MEDIA_LIVE.md)；不能逐帧分析不妨碍单独预览。 | H5 图库截图等于真实微信摄像头；缓存一个模型就能在微信运行 MediaPipe |

## 按原始文档查

| 原始文档 | 可追溯入口 | 不应误读为 |
|---|---|---|
| [README](../README.md) | [可生成的案例](../examples)及[CLI](../cli) | 所有产品需求均已发布 |
| [AGENTS](../AGENTS.md) | [实际入口 QA](../qa)、[自动化](../tests) | 通过构建就是三端真机与审美验收 |
| [AI](AI.md) | [统一调用](../src/ai/public.ts)、[可选宿主](../src/ai/optional-hosts.ts) | 微信已有本地 MediaPipe、语音模型已随包提供、所有设备自动选最佳 GPU |
| [AI_CLASSIFIER](AI_CLASSIFIER.md) | [网页分类](../src/ai/mediapipe-web.ts)、[可选原生](../src/ai/native) | 浏览器验证意味着全部平台及真机功耗已验证 |
| [APP_SECURITY](APP_SECURITY.md) | [应用锁和凭据](../src/security)、[系统动作](../src/system/apps) | 普通持久存储等于不可导出密钥，iPhone 可禁止所有截屏 |
| [APP_TEMPLATES](APP_TEMPLATES.md) | [工程生成器](../cli)、[源码模板](../templates) | 生成模板等于商户后台、支付和发布配置均就绪 |
| [ARCHITECTURE](ARCHITECTURE.md) | [条件出口](../package.json)、[公开接口](../src/index.ts) | 每个宿主都提供每种 HTTP 方法与原生服务 |
| [BLE_GATT](BLE_GATT.md) | [蓝牙实现](../src/hardware/bluetooth) | 系统配对、GATT 连接与读写是同一件事；无外设能验通 |
| [CAMERA](CAMERA.md) | [相机](../src/hardware/camera)、[可见示例](../examples/camera) | 前台连续扫描等于后台采集；小程序打包等于实体扫码 |
| [COMMON_APIS](COMMON_APIS.md) | [硬件](../src/hardware)、[系统](../src/system) | 候选 API 名字就是本版已实现承诺 |
| [CONNECT](CONNECT.md) | [局域网连接与聊天](../src/connect) | 已自带跨网 VPN、媒体中继、无人值守后台 |
| [EXPO_MEDIA](EXPO_MEDIA.md) | [媒体驱动](../src/media)、[原生模板](../templates/expo) | Expo Go 和所有设备编解码均可直接使用 |
| [FILE_TRANSFER](FILE_TRANSFER.md) | [网络文件传输](../src/network/transfer)、[文件系统](../src/storage/file) | 进程内重试就是跨重启续传；断点下载等于 tus 上传 |
| [HTTP_REQUEST](HTTP_REQUEST.md) | [HTTP](../src/network/http)、[流式 POST](../src/network/streaming-post.ts) | 受控回环就覆盖微信域名白名单、生产网关和所有平台分块传输 |
| [LAN_PAIRING](LAN_PAIRING.md) | [微信发现](../src/connect/wechat-discovery.ts)、[原生发现](../src/connect/native-discovery.ts) | 测试对端等于官方 LocalSend 跨实机首次信任 |
| [LOCAL_TRANSFER](LOCAL_TRANSFER.md) | [接收](../src/connect/receiver.ts)、[原生发送](../src/connect/native-send.ts) | 兼容受测的 HTTPS 子集等于支持 LocalSend 所有版本和选项 |
| [LOCATION_SYSTEM](LOCATION_SYSTEM.md) | [系统动作](../src/system)、[地图](../src/map) | 控制器回调等于已测后台定位/权限撤销 |
| [MAP_LOCATION](MAP_LOCATION.md) | [地图与坐标](../src/map) | 合成服务已测出实际密钥限流/无 GMS 路线和地理围栏 |
| [MEMBERSHIP](MEMBERSHIP.md) | [会员、权益与支付渠道](../src/membership) | 客户端回执等于生产支付、退款、商店收据验证 |
| [NATIVE_CLI](NATIVE_CLI.md) | [原生编译 CLI](../cli/native.mjs)、[Expo 模板](../templates/expo) | APK 打包等于 Android STL 渲染已验；签名或发布已授权 |
| [NATIVE_HTTP](NATIVE_HTTP.md) | [原生客户端](../src/network/index.native.ts)、[HTTP](../src/network/http) | 只支持早期 GET；本地合同证明所有商业服务均可用 |
| [P0-media](P0-media.md) | [媒体编辑和实时预览](../src/media/editor)、[媒体宿主说明](MEDIA_LIVE.md) | 无逐帧接口便不能预览；本地录制就是通话或屏幕共享 |
| [P0](P0.md) | [同源起步应用](../examples/field-notes) | 口袋尺寸浏览器截图就是 Android/iOS/微信实机一致 |
| [P0_LIFECYCLE_NOTIFICATIONS](P0_LIFECYCLE_NOTIFICATIONS.md) | [通知](../src/system/notification)、[闹钟](../src/system/alarm) | 测试时钟代表杀进程、重启、静音和时区切换都已验 |
| [P1_STORAGE](P1_STORAGE.md) | [本地库](../src/storage)、[同步](../src/sync) | 本地事务等于服务器已确认；普通备份含生产密钥 |
| [ROADMAP](ROADMAP.md) | [原始阶段及当前进度](INTEGRATION_STATUS.md) | 每项路线图候选都是当前无条件跨端保证 |
| [STRUCTURE](STRUCTURE.md) | [模块源码](../src)、[公开包路径](../package.json) | 每个设想中的子目录都必须创建空模块 |
| [WIRELESS](WIRELESS.md) | [Wi-Fi/蓝牙及权限](../src/hardware)、[权限恢复](../src/system/permission) | 连接 SDK 设备等于系统配对；普通应用可无提示切换任意网络 |
| [graphics](graphics.md) | [STL、测量和几何](../src/graphics)、[基础网格编辑](../src/graphics/mesh-edit.ts) | 仿射/删面等于任意实体布尔；合成模型帧率代表真实牙模 |

### 后续工程指南也要分清

这些指南说明如何调用和验证上表，不是新的原始需求。支持条件以具体平台和宿主为准：

- **界面、应用、账户：**[主题与手势](UI.md)、[应用基础](APP_FOUNDATION.md)、[业务能力](BUSINESS_CAPABILITY_STATUS.md)。实际手机的触感、性能和主观审美仍须单独验。
- **硬件、权限：**[系统服务](SYSTEM_SERVICES.md)、[外设](DEVICE_CONTROLS.md)、[配对/NFC/生物认证](HARDWARE_ACTIONS.md)、[权限与应用内操作](PERMISSIONS_AUTOMATION.md)、[Android 录屏](SCREEN_RECORDING.md)。生成工程不是已经许可访问设备。
- **媒体、图形：**[播放控制](MEDIA_CONTROLS.md)、[编辑](MEDIA_EDITING.md)、[实时预览](MEDIA_LIVE.md)、[图片及二维码](IMAGE_TOOLS.md)、[原生 STL 试验](native-stl-lab.md)。受控输入不是实体手机现场采集。
- **AI：**[原生宿主](AI_NATIVE.md)、[可选任务与服务](AI_OPTIONAL_TASKS.md)、[视觉、文本、音频和模型](AI_TASKS.md)。不替用户选外部服务、上传资料或下载受许可约束的权重。
- **文件、同步、通信：**[数据与传输](FILE_DATA_STREAMS.md)、[HTTP 恢复及业务同步](SYNC_RESUME_STREAM.md)、[附近聊天](NEARBY_CHAT.md)、[自愿通话](NEARBY_CALL.md)。不同协议的进度和回执不能互换。

### 本批独立开发自检（不是集中验收）

实际经 CLI 创建消费工程，微信和 H5 构建成功。Chromium 158 在 390×844 视口点击 6 个相机/图库入口：选取 68 字节合成 PNG、拒绝文本、取消、检查不支持的硬件入口；0 次设备开启/操作网络请求及页异常。见[实际 H5 手机视口截图](../qa/evidence/camera/wechat-host-h5-fallback-390x844.png)。它不是微信扫码截图；点击真实相机、微信扫码回调及系统授权须由对应真机单独记录。

## 如何交验

1. 汇齐各候选到同一提交，再从同一提交跑 Node/Bun 全套、严格 TypeScript 和 CLI 生成的真实业务页面。单个候选的定向自检不替代集中验收。
2. Android、iOS、微信分别记录“构建”“模拟器/开发工具”“实体设备”；附 commit、版本、原始日志和界面截图。可选项同时检查未安装/拒绝/取消/前后台；不得移除失败断言换通过。
3. 实际设备与受权的服务环境另列。Android STL 受自托管 KVM 可用性限制；未获得可读写的专用环境时记录阻塞，不改宿主权限也不改成跳过成功。小程序需要真实 AppID；商业服务、支付票据和语音模型不靠实际生产交易或假数据补证。
