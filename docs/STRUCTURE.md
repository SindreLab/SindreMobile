# 目录结构规范

按功能组织，统一公开入口，平台差异内部适配。初期单包，按需导入；不提前创建空目录或拆分大量包。

```text
src/
  ui/ (basic, layout, form, navigation, feedback, display, overlay)
  theme/ (tokens, presets, typography, icons, provider)
  animation/
  gesture/
  app/
  graphics/ (canvas, svg, image, chart, three)
  media/ (audio, video, stream)
  hardware/ (camera, bluetooth, wifi, nfc, usb, sensor, location, haptics, biometric, device)
  network/ (http, websocket, sse, webrtc, mqtt, tcp, udp, transfer)
  storage/
  auth/
  system/
  ai/
  utils/
  platform/
  index.ts
cli/
templates/
examples/
showcase/
tests/
docs/
scripts/
.github/workflows/
AGENTS.md
README.md
package.json
tsconfig.json
bun.lock
```

## 模块规则
功能模块拥有自身的平台实现及测试，platform 仅提供共用平台检测与适配基础，不集中堆积业务实现。模块公开 index.ts，内部实现不对外暴露。支持根入口与按需子路径导入，避免根入口加载全部原生依赖。平台文件后缀及构建解析规则在 P0 实测后确定。

## 视觉系统
theme/tokens 统一颜色、字体、间距、圆角、阴影、材质、动效；presets 提供 Modern、Premium、Studio 候选主题。UI 消费统一设计变量，支持局部覆盖。showcase 为组件展示、真实截图与交互验收应用。

## 应用开发
cli 管理创建、调试、环境检查、一键编译；templates 保存可运行模板；examples 包含不超过 50 行手写业务代码的基础应用及专业示例。tests 包含单元、集成、构建、视觉回归和真机验收。

## 边界
auth 管理身份认证，network 负责通信并接入认证，不重复实现；media 管理播放录制，hardware 管理设备访问；app 管理应用壳与路由。禁止循环依赖、无意义转发层、提前抽象。目录按实际需求创建。Taro 及具体平台适配方式仍待验证。

## 兼容性基础设施
platform/ 负责能力检测、统一警告和降级契约；各功能模块提供平台实现及安全替代入口；cli/ 汇总构建兼容性报告；tests/ 覆盖同一源码三端构建和不支持能力的运行路径。避免在业务层散布平台判断。

## 扩展硬件目录
hardware/ 按实际实现增加 infrared/、flashlight/、screen/，sensor/ 管理各类传感器；录音与音频处理归 media/audio/，不重复建设麦克风业务接口。特殊设备 SDK 按需隔离。

## 系统服务扩展
system/ 按需增加 alarm/、timer/、notification/、calendar/、contacts/、background/、settings/；app/ 管理版本、更新和生命周期；复用统一权限、能力检测及警告机制。

## 辅助自动化与权限
src/automation/ 管理应用内及平台允许的系统级自动化，按需划分 gesture、element、screen、service；src/system/permission/ 为唯一权限管理入口，统一授权引导、设置跳转、前后台恢复检测及警告；UI 复用统一主题。

## 综合能力目录扩展
按实际需求在 src/ 增加 state/、i18n/、vision/、speech/、sync/、plugins/；文件、数据库及安全存储归 storage/，局域网、P2P、串口等按通信与硬件职责归 network/ 或 hardware/，系统集成归 system/，完整业务组件归 ui/ 或 app/ 对应模块。复用已有模块，禁止重复实现。CLI 扩展环境、兼容性、权限、图标、启动页、测试、性能、签名和发布工具。

端侧 AI 优先采用 MediaPipe Tasks，统一单次识别、实时跟踪、可视化组件与自动模型管理；具体 API、平台适配、性能及验收规范以 [AI.md](AI.md) 为准。先验证原生桥接与三端降级，再按需实现，LiteRT/LiteRT-LM 后续扩展。

设备互联以中国大陆可用、离线优先、通用标准、简单稳定为原则；局域网文件传输、近距离分享、聊天为核心验收场景。优先标准局域网通信及 LocalSend 兼容，Google Nearby Connections 仅可选，跨网复用 SindreLink；禁止核心功能依赖 GMS 或境外服务。统一 API、组件、平台降级及验收详见 [CONNECT.md](CONNECT.md)。

应用管理与安全：支持平台允许的应用查询、跳转、分享、安装引导、自身应用锁、生物识别、安全存储及文件加密；系统权限不可绕过，能力不足统一提示且不影响编译。复用已有模块，详细 API 与验收见 [APP_SECURITY.md](APP_SECURITY.md)。

地图与定位优先中国大陆可用的系统定位及高德地图可选适配，支持外部地图启动、导航、地点搜索、位置选择、坐标系管理和权限引导；多端受限时统一警告。详见 [MAP_LOCATION.md](MAP_LOCATION.md)。

通用会员系统作为独立可选能力，提供认证、用户中心、会员权益、支付订阅及产品级组件；服务端负责真实权益和支付校验，遵守平台支付政策，国内可用且不引入无关依赖。详细 API、架构与验收见 [MEMBERSHIP.md](MEMBERSHIP.md)。

通用能力优先于垂直业务：核心库只沉淀可自由组合的基础能力和跨行业业务组件；商城等常见应用通过可编辑源码模板提供，不建立独立 Commerce 大模块，不内置垂直业务规则。模板按需生成，不增加核心运行时依赖。详见 [APP_TEMPLATES.md](APP_TEMPLATES.md)。
