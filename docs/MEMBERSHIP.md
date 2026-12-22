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
验收：典型会员应用手写业务代码不超过 50 行；三端编译、无 GMS Android、国内网络、支付取消/失败/重复回调、续订/退款/恢复购买、过期权益、服务端鉴权及真实界面截图。以上为设计目标，尚未实现或验证。
