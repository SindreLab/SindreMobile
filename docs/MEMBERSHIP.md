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
