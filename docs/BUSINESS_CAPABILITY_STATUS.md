# 业务与账户：已经能做什么，哪些需要宿主

这是本分支在总装前的接口与证据清单，**不是发布或三端验收结论**。桌面 Chromium 的手机视口不是实体手机，合成服务器不是生产账户。以下服务均未使用真实客户、商户或病例。

| 文档目标 | 分支可直接调用 | 数据来自哪里／未覆盖 |
| --- | --- | --- |
| 路由、语言、状态、诊断 | `router.push/back/replace`、`state.set/subscribe`、`i18n.setLanguage/t`、`logger`、`app.onError/getCrashReport`、React 错误边界 | 生成的换算工具实际切页、切中英、重试错误。默认诊断只留内存，不是原生进程崩溃采集器。[操作实图](../templates/capabilities/evidence/README.md)。|
| 认证与资料 | `createAccount` 的 login、register、getInfo、updateInfo、logout、resetPassword。可选 deleteAccount / getDeletionReceipt 严格区分待审核与已删除；未接宿主不操作。 | 登录/撤销在合成 HTTPS 工作区发生；修改资料及官方找回采用接口用例，没有发邮件/短信，找回不等于密码已更改。|
| 会员与订阅 | `createMembership` 的状态/权益/带展示确认的 checkout、收据查询；`createMemberCenter` 读方案/用量/积分/会话/账单；`createSubscription` 确认后停未来续费或恢复已有购买。 | 控制服务读到本人实际活跃会话与已上传文件，未开通的栏目显示未接入。内置微信桥、支付宝 App Pay 宿主适配、Apple StoreKit 2 iOS 模块、可选华为 IAP 适配；本人服务端签发报价和验票。状态以服务器核准为准，未进行真实购买、续费或退款。[账户截图](../templates/capabilities/evidence/08-live-member-center-390.png)。|
| 会员活动、奖励及设备限制 | `createMemberBenefits` 读取本人状态、签到、领券、登记邀请、撤销选定会话；服务端确认后再刷新。 | 可选回环 HTTPS 沙箱已测重复签到、跨账号券与邀请、每账号 3 个活动会话、仅撤销选中的其他会话；积分不可兑换，无生产活动或实付。|
| 应用自身隐私 | `createAppLock()`、`createScreenPrivacy()`、`openLocalFileVault()` 及 `createFileVault()`。 | 浏览器 IndexedDB 重开后能凭同账户密钥读回自己的文件；Android 窗口保护、iOS 任务预览需官方原生宿主。不能禁止浏览器/iOS 系统截图。`sindremobile/security/device` 提供 Android Keystore / iOS Secure Enclave 设备绑定文件保险箱，不支持时不退回明文；缺原生真机证据。[隐私证据](../templates/capabilities/evidence/browser-security.json)。|
| 资源核对与设备证明 | `checkIntegrity(bytes, sha256)`；`createDeviceCheck(...).checkDevice(purpose,confirm)` 对接 Play Integrity / App Attest SDK、本人后台。 | 本机标准库实际核对资源文件；设备证明协议仅合成桥，未联测真实 Google/Apple 账户，不能用于保证手机未越狱。|
| 地图定位 | 独立地图跳转/选点；`createMapData` 地理/逆地理编码、搜索、周边、步行/驾车路线；`createFence().update(userFix)`。 | 官方高德 Web 服务需部署方授权和服务端 key；截图为已有会话＋模拟高德响应。外部地图唤起不算导航完成；前台围栏不是系统后台地理围栏。[地图实图](../templates/capabilities/evidence/07-workspace-map-390.png)。|
| 可编辑应用模板 | 文档 12 类：shop、chat、transfer、assistant、device、camera、media、tools、dashboard、booking、form、map；另有 orders 和 member，共 14 个生成入口。| 生成可用不等于都在所有手机实测。邻近消息和传输依赖通信批次，不把系统分享当作对端收件；扫码≠通用视觉识别；本机模型未装不会假装有回答。|
| 订单、离线记录 | 登录→订单→手动选文件确认上传→重新读取服务端 STL；分账户草稿、恢复、显式版本同步、冲突不覆盖。| [订单实测](../templates/orders/evidence/README.md)。预约模板目前收集时段意向，不占用真实商户时段；商城本地草稿不创建实付订单；未部署生产后端。|

本表列出业务模块自身的证据，组合版本的源码与平台边界见[文档验收矩阵](CAPABILITY_ACCEPTANCE.md)。本地沙箱与原生构建均不替代用户真机、商户沙箱或生产支付验收。参见[应用基础](APP_FOUNDATION.md)、[账户与会员](MEMBERSHIP.md)、[地图](MAP_LOCATION.md)、[应用安全](APP_SECURITY.md)及[模板](APP_TEMPLATES.md)。

### 本批公开入口证据（源码 `db361c35`）

- [合成活动开启后的真实 H5 画面](../templates/capabilities/evidence/09-member-benefits-390.png) / [两种模式的测量记录](../templates/capabilities/evidence/member-benefits-sandbox.json)。CLI 生成会员模板、严格 TypeScript、H5 与微信构建通过；微信仅编译，无真实 AppID 或手机验收。
- Chromium 390×844 实际点击打开 → 取消不提交 → 确认签到 → 余额刷新为 1 → 领取与刷新体验券 → 退出；未选连接前 0 个 API 调用，页面异常、对外调用、真实支付均为 0。沙箱另验证另一账户接受邀请码、每账号 3 个会话、撤销指定会话后返回 401。界面图不是原生或物理设备。
- 6 个定向测试文件在 Node 24.24.0 与 Bun 1.3.14 均为 26/26。本机 HTTPS 的业务行为不等同真实厂商 SDK；未用生产账户、商户证书或真实订单。新原生模块随生成工程复制，但本轮未编译 Android/iOS 原生插件、未用真机 Keystore/Secure Enclave、未完成商户沙箱链路；这些在合包后由对应设备/合规宿主验收。
