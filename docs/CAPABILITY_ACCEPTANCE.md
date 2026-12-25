# 哪些能用，哪些还没验过？

本页针对[原始文档清单及历史 CI](INTEGRATION_STATUS.md)的同一批 29 份文件。源码基线是[已合并的 #31](https://github.com/SindreLab/SindreMobile/pull/31)，不是安装包或发布承诺。下表的“入口”是可以追到的源码；“待验”是仍然缺的证据，**不是该平台已通过**。没有把 29 个文件当成 29 个功能算百分比。

## 看结论前，先区分四件事

- **尚缺实现**：主线只在当前进程保存的下载恢复信息，不能叫“退出再打开自动续传”；共享网络只提供了显式绑定的连接/文件/消息，不等于移动 VPN；变换模型或删面不等于布尔和任意拓扑编辑。
- **平台有意不同**：微信的扫码组件并不是 MediaPipe；iOS 不提供任意应用枚举，Android 录屏需每次系统确认。无等价接口时返回不支持，不以演示桩、OCR、隐式公网服务或 app 自身截图冒充。
- **明确列为后期/按需**：UWB、LiDAR、专业设备 SDK、LiteRT-LM、Google Nearby 和 SindreLink 移动数据面是评估项。音视频通信、录屏、网格编辑等有独立增量候选时，也须逐项列明平台、支持的操作和限制。
- **代码已有、证据仍缺**：真机手势/权限、微信生产 AppID、第三方真实账号/地图、官方 LocalSend 首次配对、授权语音权重与设备速度不能由构建、模拟器或者合成回执证明。用户只授权合并源码，当前不发布。

## 按文档查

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

### 本批独立开发自检（不是集中验收）

实际经 CLI 创建消费工程，微信和 H5 构建成功。Chromium 158 在 390×844 视口点击 6 个相机/图库入口：选取 68 字节合成 PNG、拒绝文本、取消、检查不支持的硬件入口；0 次设备开启/操作网络请求及页异常。见[实际 H5 手机视口截图](../qa/evidence/camera/wechat-host-h5-fallback-390x844.png)。它不是微信扫码截图；点击真实相机、微信扫码回调及系统授权须由对应真机单独记录。

## 如何交验

1. 汇齐各候选到同一提交，再从同一提交跑 Node/Bun 全套、严格 TypeScript 和 CLI 生成的真实业务页面。单个候选的定向自检不替代集中验收。
2. Android、iOS、微信分别记录“构建”“模拟器/开发工具”“实体设备”；附 commit、版本、原始日志和界面截图。可选项同时检查未安装/拒绝/取消/前后台；不得移除失败断言换通过。
3. 实际设备与受权的服务环境另列。Android STL 受自托管 KVM 可用性限制；未获得可读写的专用环境时记录阻塞，不改宿主权限也不改成跳过成功。小程序需要真实 AppID；商业服务、支付票据和语音模型不靠实际生产交易或假数据补证。
