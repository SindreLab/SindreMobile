# 通用会员、认证与支付规范

## 定位
独立可选模块，面向商业应用的通用认证、会员权益、支付及订阅交互；不建设完整会员业务后端，不使用时不增加相关运行时依赖。中国大陆可用、极简 API、默认精美组件、多端编译与统一能力警告。

## 候选 API
auth.login/register/logout/resetPassword；user.getInfo/updateInfo；membership.isActive/hasAccess/subscribe/show/getPlans/getStatus；entitlement.getUsage；payment.pay；subscription.cancel/restore；order.getAll；points.getBalance；device.getSessions。默认登录、会员中心、支付选择界面；高级配置可选。支持自建服务及第三方适配，不绑定单一供应商。

```tsx
<RequireMembership feature="ai">
  <AIChat />
</RequireMembership>
```
候选组件：LoginPage、UserCenter、MembershipCenter、PricingPlans、PaymentDialog、OrderHistory、RequireMembership。默认完整加载、空状态、失败、取消、续费、恢复购买、权益说明与无障碍体验；明确价格、周期、自动续订和取消方式。

## 服务端边界
认证、会员有效期、权益、额度、订单、支付验证、退款、订阅状态及设备限制以服务端为准。客户端组件仅控制展示，不替代服务端鉴权。支付回调及凭证由服务端校验，幂等处理，不以客户端支付成功提示直接发放权益。安全存储令牌，支持过期、撤销、退出和账号删除；离线权益须明确有效期及策略，不伪造状态。不得打包支付商户密钥。

## 中国大陆及平台适配
微信支付、支付宝、Apple IAP、可选华为 IAP 与自建支付接口按平台及商品类型适配。数字会员、虚拟商品、实物服务遵守当地法规及当前应用商店/小程序政策，不绕过平台支付规则。无需 GMS 或境外服务即可使用核心认证及会员功能；平台不支持时统一提示且仍可编译，不静默切换支付渠道。

## 结构及路线
复用 auth、app、network、storage/security；按需建立 membership、payment 等模块，避免重复用户状态和支付实现。
P0 认证、用户信息、登录状态；P1 会员等级、权益、会员中心；P2 支付、订阅、订单、额度；P3 积分、签到、优惠券、邀请奖励、设备限制。
验收：典型会员应用手写业务代码不超过 50 行；三端编译、无 GMS Android、国内网络、支付取消/失败/重复回调、续订/退款/恢复购买、过期权益、服务端鉴权及真实界面截图。以上为目标能力，已实现的范围列在下方，不代表所有供应商接入。

## 已实现的调用与边界

```ts
import {createMembership} from 'sindremobile/membership'
const m = createMembership({status: readAuthenticatedMembership})
const state = await m.getStatus()                  // 始终查询当前账号的服务端
if (await m.hasAccess('file.upload')) showUpload()
```

`readAuthenticatedMembership` 返回 `{tier,state,serverTime,validUntil,features}`；两个时间为带时区的 ISO 时间，永久席位的 validUntil 为 null；访客或过期不授予会员专属权益。普通免费权限仍由应用独立处理。请求失败不使用过期缓存。`sindremobile/membership/gate` 的 `RequireMembership` 只管展示，组件可分别提供 loading、denied、error，不替服务端鉴权。

如果业务已有合规渠道，按需提供服务端 `quote` / `order` 和同一个渠道的 `present(reference)` 作为第二个参数。调用 `m.checkout({planId, channel, confirm})` 时，确认页必须展示服务端报价的金额（最小货币单位）、币种、续费周期及取消方法。服务器必须把 reference 绑定账号、渠道、报价和期限，按 reference 幂等处理；商户密钥及签名留在服务器。支付 SDK 回调不能授予权益；接口只以服务端订单状态为准。等待结果失败会保留 reference、返回 pending，用户可 `getOrder(reference)` 核对，不自动重发。退出/重启请从服务器取得本人的未完成订单。不提供商户账户、真实交易、自动签约/重试；原生微信支付、支付宝、Apple IAP、华为 IAP 的商业接入及真机测试由有资质的应用完成后独立验收。

### 可替换的账户层

`createAccount({login,me,revoke})` 复用业务已有认证服务。只有 `me` 被服务端确认，快照才变为 authenticated。组件订阅的是用户标识/显示名，不含访问令牌；新实例不自动读取普通存储。账号切换会使在途登录过期。退出返回 `{localCleared, serverRevoked}`，即使离线仍清空本地视图，但不会声称服务端已撤销。当前请求收到正式的 401 后可调用 `invalidate()`；有需要时注入宿主真实的注册/账号找回入口。这不是可发短信或邮件的账户后端。禁止把支付/商户凭据塞进前端，真实会员业务仍须逐请求服务端核准。

`rights.invalidate()` 会使在途旧权益响应作废，并立即通知 `RequireMembership` 隐藏旧内容、重新读取；模板在登录和退出时已经调用。服务端收回权益后也可在自己的事件处理里显式调用。UI 仍不能代替资源接口核准。

### 微信小程序收银台（显式按需）

`import {createWechatPaymentPresenter} from 'sindremobile/membership/wechat'`。把宿主已鉴权的 `getTicket(reference)` 交给该适配，再提供给 `createMembership`。它只把服务端为本笔订单签发的参数白名单交给 `wx.requestPayment`；不会向商户代签或接触私钥，不支持时不改跳其他供应商。收银台成功回调仍须查询服务端核过的订单。此 PR 只做了合成参数的桥接测试，**不是商户小程序在线支付验收**。其他渠道可用下方内置适配，或注册自己的一个渠道。见[微信支付官方小程序说明](https://pay.wechatpay.cn/doc/v3/merchant/4012791898)。

**账号变化期间的收银台。** 收到新登录或退出时调用 `invalidate()`：旧账号仍在等待确认的报价不再打开渠道；已向系统提交的交易不能由客户端撤销，但迟到的回执和待核对编号不会显示到新账号。原账号再次登录后从自己的服务端订单列表恢复，不能用界面状态推断已付款。

### 一次请求的账户中心

`const center=createMemberCenter(signal=>myApi.readOwnOverview(signal)); const profile=await center.getOverview()`。一屏只发一次请求，返回本人可见的方案、用量、账单、积分及访问会话。需要单项时可 `getPlans()`、`getUsage()`、`getOrders()`、`getBalance()`、`getSessions()`；支持宿主的 AbortSignal，切换账号调用 `invalidate()`。对未接入的栏目服务端返回 `null`，不会伪报为零积分或无账单；已接入且确实没有项目才返回空列表。会话的公开 ID 不能是访问令牌，界面需要显示的是访问情况，不是设备指纹。

`member`/`shop` 的会员页默认仍可离线预览；点击「连接账户中心」后才启用自己部署的 HTTPS 服务。受控联调服务只展示本人的实际文件计量和活跃会话，不提供付费方案、交易账单和积分。业务要展示这些栏目须接真实后台，不可采用本机样例代替。合同数据不等同商户或身份平台验收。

### 改显示名、找回账号与订阅维护

`account.getInfo()` 向账号服务重新读取；`await account.updateInfo({displayName:'我的工作室'})` 仅发送显示名，然后重新取回本人资料。角色和权益不可借此修改。`account.resetPassword(identifier)` 是由宿主发起的正式找回请求，SMS、邮件、凭据校验仍属于认证提供方；返回不表示密码已经更改。

`const sub=createSubscription(mySubscriptionService)`；`await sub.cancel(intent=>showConsent(intent.explanation))` 停**未来自动续费**，而不是即刻收回已付权益；`await sub.restore(intent=>showConsent(intent.explanation))` 向宿主核对已有购买，不发起新购买。服务端的 `prepare/apply/receipt/status` 必须属于同一账号和官方渠道，动作按一次性 ticket 幂等。取消、恢复均需用户确认；断网保留 `sub.getPending()`，用 `sub.getReceipt(ticket)` 核对。状态 applied 只来自服务端核过的操作回执；没有提供方时不要启用按钮。本次路径使用合成服务验证，没有操作真实订阅。

### 同一个入口，按设备选择渠道

```ts
import { createMembership } from 'sindremobile/membership'
import { createAlipayPresenter, createHuaweiPaymentPresenter } from 'sindremobile/membership/channels'
import { createApplePaymentPresenter } from 'sindremobile/membership/apple'

const pay = createMembership(myMemberService, [
  createAlipayPresenter({host: aliSdk, getTicket: api.getAliTicket}),
  createHuaweiPaymentPresenter({host: hmsIap, getTicket: api.getHuaweiTicket, deliver: api.deliverHuawei}),
  createApplePaymentPresenter({getTicket: api.getAppleTicket, deliver: api.deliverApple}),
])
const channels = await pay.getChannels()  // 用于画渠道选择器；不代表商户已获准售卖
// 用户选中渠道后调用，不能用未选渠道替换：
await pay.checkout({planId, channel: selectedChannel, confirm: showFullPriceAndRenewal})
```

* **支付宝（App Pay）**：原生宿主提供 `alipay(signedOrder)`，如 [React Native 桥](https://github.com/uiwjs/react-native-alipay)；业务后台按[支付宝 App 支付规范](https://opendocs.alipay.com/open/204/105051)签发本单完整订单串。客户端核对金额、币种和方案后原样传递，不实现免密代扣，收银结果不替代商户异步通知。这里不是小程序、H5 收单或 iOS 数字商品规则的替代方案。
* **Apple IAP（StoreKit 2）**：生成的 Expo iOS 宿主自动链接原生模块；SKU、店面标准价格、币种、商品类型与本人 `appAccountToken` 均须匹配。未接促销价或特殊优惠时不要向用户承诺该价。服务端核验[交易凭证](https://developer.apple.com/documentation/storekit/transaction)，按商家目录把它归属到本人已确认订单，履约并按交易号幂等回执后才 finish。启动或回前台调用 `apple.recoverUnfinished(accountToken)`，也可监听 `apple.onTransactionsChanged(...)`；只有已核实的交易会结束，不自动开启新购买。模拟器测试与 App Store 商户验收是两件事。
* **华为 IAP（可选 Android HMS）**：业务选择 [HMS 官方 React Native 插件](https://github.com/HMS-Core/hms-react-native-plugin/tree/master/react-native-hms-iap)，把它的 IAP 模块传入 `host`；未加载时不显示此渠道，不影响其他端。核对已选 SKU、绑定、价格及续订属性后打开系统收银台，向服务端原样提交签名数据。只有收到匹配的已履约回执才消耗可消耗商品；`huawei.recoverOrder(reference)` 分页核对本单购买记录，不重新购买。
* **取消、断线、切账号**：技术可用性由宿主检测，可卖哪些商品由商户及商店决定。确认后发现商品或金额变化会在弹收银台前报错；已交给厂商但结果未知时只核对原单。不要将“已提交”显示成“已付款”。退出或换用户后调用 `pay.invalidate()` 并丢弃本账户的恢复任务。
* **验收边界**：接口测试只用本机服务与模拟厂商回执；未使用商户证书、苹果/华为/微信账号，未完成厂商沙箱或真机购买、续费、退款的端到端验收。本库不签发支付订单、实现收据验证后端或自动部署商户服务。

### 会员活动、设备限制与删除账号

```ts
import { createMemberBenefits } from 'sindremobile/membership'
const activity = createMemberBenefits(currentUser.id, api.myRewards)
const view = await activity.getStatus()
const receipt = await activity.checkIn(i => showConfirm(i.title, i.explanation))
// receipt.state === 'applied' 才能提示成功；余额重读 getStatus()，不在客户端 +1。
activity.close() // 退出登录或切换用户
```

`getStatus()` 一次取得当前账号的积分、签到、券、邀请码及活跃设备数量与上限。未开通的单项为 `null`；可选的动作有 `claimCoupon(券ID,confirm)`、`acceptInvitation(对方邀请码,confirm)` 和 `revokeDeviceSession(公开会话ID,confirm)`。不读取通讯录、不群发邀请、不把访问令牌当设备号。**真正的设备上限由登录服务在签发会话前执行**；客户端只展示和请求撤销。结果不明保留 `getPending()?.ticket`，用 `getReceipt(ticket)` 查证，不自动重复。跨进程恢复从自己的已鉴权服务列出待办；公开编号不构成授权。

服务实现 `status/prepare/apply/receipt`：准备时不写；在后台把账号、动作、目标、有效期和一次性 ticket 绑定，提交与发奖幂等，核对回执再读最新视图。仓库内 `templates/orders/member-benefits.mjs` 是可选择的**合成 HTTPS 回环沙箱**，验证一次签到、体验券、邀请码与设备会话上限，进程退出即清空；不是商业积分系统。真实业务的邀请奖励、防刷、跨账户访问控制、积分台账/过期、服务持久化必须在后台执行。

`createAccount` 的可选 `deletion(token)` 返回同样的准备／幂等执行／查询服务。调用 `account.deleteAccount(intent=>showConfirm(intent.title,intent.explanation))`，取消不写，待审核或掉线不显示已删除，只有本人后端返回 `applied` 才清除客户端会话。原单可 `getDeletionReceipt(ticket)`，服务端应按自身合规要求重新验证身份、处理已撤销会话的后续通知；本库不在手机上冒充删除云端数据。
