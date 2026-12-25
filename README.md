# SindreMobile

面向 Android、iOS、微信小程序的移动应用开发基础库。独立于 SindreJS（Web）和 SindrePy（算法及后端）。当前主线已包含 P0–P3 的部分实现，没有正式发布。按原始 29 份文档查看[功能与验收边界](docs/CAPABILITY_ACCEPTANCE.md)。第一个可运行示例是「项目手记」：从同一份业务源码请求公开项目动态、刷新、扫码或手输编号。详见 [运行示例及平台实测矩阵](docs/P0.md)；尚未达到三端正式发布条件。

- [三端构建和真机验收](docs/NATIVE_CLI.md)
- [选择、上传与下载文件](docs/FILE_TRANSFER.md)：最短调用、取消、进度和平台实测范围。
- [长期规划](docs/ROADMAP.md)
- [通用 HTTP 请求](docs/HTTP_REQUEST.md)：JSON 写入、方法矩阵、取消和错误处理。
- [架构与技术选型](docs/ARCHITECTURE.md)
- [开发规范](AGENTS.md)

## 核心原则
易用性优先：能一行代码解决坚决不用两行。API 简洁、自然、符合人的使用逻辑；默认即可使用，高级需求可扩展。

## 应用开发目标
50 行以内创建一个可运行、有完整基础交互的应用；一条命令完成指定平台编译。提供开箱即用的模板、默认主题、路由及构建配置。

## 产品愿景
让移动应用开发像编写 Python 脚本一样简单，同时具备商业级应用的视觉质量和扩展能力。美感是库的核心追求：默认样式即具备产品级品质，无需业务开发者额外美化。

目录结构以 [docs/STRUCTURE.md](docs/STRUCTURE.md) 为准，按实际功能创建目录，避免空模块和过度拆分。

## 跨平台承诺（建设目标）
一次编写，多端生成，体验一致，优雅降级。可选功能不受平台支持时仍可编译，运行时提供统一警告与可用替代方案；不伪造成功，不掩盖真实构建错误。

高频场景优先建设：扫码、Wi-Fi 检测与连接、蓝牙搜索与配对/连接等完整任务封装，详见 [docs/COMMON_APIS.md](docs/COMMON_APIS.md)。需要倒计时、系统闹钟、日历、通讯录或打开其他应用时，请看[系统服务：用法与平台限制](docs/SYSTEM_SERVICES.md)。P0 验证平台能力，P1 优先交付单行 API 与默认交互。

## 综合能力定位
SindreMobile 是跨平台移动应用基础库，覆盖应用框架、视觉组件、文件数据、图像与语音 AI、设备互联、系统服务、辅助自动化及开发发布工具。优先交付精致默认体验和极简调用，专业能力按需求扩展。详细候选能力见 [COMMON_APIS.md](docs/COMMON_APIS.md)。

端侧 AI 优先采用 MediaPipe Tasks，统一单次识别、实时跟踪、可视化组件与自动模型管理；具体 API、平台适配、性能及验收规范以 [docs/AI.md](docs/AI.md) 为准。先验证原生桥接与三端降级，再按需实现，LiteRT/LiteRT-LM 后续扩展。

设备互联以中国大陆可用、离线优先、通用标准、简单稳定为原则；局域网文件传输、近距离分享、聊天为核心验收场景。优先标准局域网通信及 LocalSend 兼容，Google Nearby Connections 仅可选，跨网复用 SindreLink；禁止核心功能依赖 GMS 或境外服务。统一 API、组件、平台降级及验收详见 [docs/CONNECT.md](docs/CONNECT.md)。

应用管理与安全：支持平台允许的应用查询、跳转、分享、安装引导、自身应用锁、生物识别、安全存储及文件加密；系统权限不可绕过，能力不足统一提示且不影响编译。复用已有模块，详细 API 与验收见 [docs/APP_SECURITY.md](docs/APP_SECURITY.md)。

地图与定位优先中国大陆可用的系统定位及高德地图可选适配，支持外部地图启动、导航、地点搜索、位置选择、坐标系管理和权限引导；多端受限时统一警告。详见 [docs/MAP_LOCATION.md](docs/MAP_LOCATION.md)。

通用会员系统作为独立可选能力，提供认证、用户中心、会员权益、支付订阅及产品级组件；服务端负责真实权益和支付校验，遵守平台支付政策，国内可用且不引入无关依赖。详细 API、架构与验收见 [docs/MEMBERSHIP.md](docs/MEMBERSHIP.md)。

通用能力优先于垂直业务：核心库只沉淀可自由组合的基础能力和跨行业业务组件；商城等常见应用通过可编辑源码模板提供，不建立独立 Commerce 大模块，不内置垂直业务规则。模板按需生成，不增加核心运行时依赖。详见 [docs/APP_TEMPLATES.md](docs/APP_TEMPLATES.md)。

- [统一授权与应用内辅助操作](docs/PERMISSIONS_AUTOMATION.md)

- [图形指南：图像标注、测量、图层与 STL](docs/graphics.md)

## 从可编辑模板开始

例如 `node cli/index.mjs create my-map --template map`。参见[模板入口与平台说明](docs/APP_TEMPLATES.md)；生成完整可编辑应用，不会把业务代码引入 SDK 核心。

[应用基础：路由、状态、多语言、日志与错误报告](docs/APP_FOUNDATION.md) · [会员查询与显式支付渠道边界](docs/MEMBERSHIP.md)

## 各模块快速入口

- [主题与基础界面](docs/UI.md)
- [文件、数据库与流通信](docs/FILE_DATA_STREAMS.md) / [断点续传和同步](docs/SYNC_RESUME_STREAM.md)
- [图片和通用二维码](docs/IMAGE_TOOLS.md)
- [录音、播放](docs/MEDIA_CONTROLS.md) / [媒体编辑](docs/MEDIA_EDITING.md) / [实时相机](docs/MEDIA_LIVE.md)
- [端侧及选配 AI](docs/AI_TASKS.md) / [OCR、服务网关和降噪](docs/AI_OPTIONAL_TASKS.md)
- [设备互联](docs/CONNECT.md) / [近距聊天](docs/NEARBY_CHAT.md)

本次合包后的实现与生产发布验收分开记录，实体设备及真实服务不以模拟替代。

[原始文档逐项功能及集中验收清单](docs/INTEGRATION_STATUS.md)。
