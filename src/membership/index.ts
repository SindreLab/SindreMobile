import { CheckoutNotPresented } from './checkout-guard.ts'
/** 服务端权威的会员状态。界面可据此展示，但受限资源仍必须在服务端重新鉴权。 */
export interface MembershipStatus {
  tier: string
  state: 'guest' | 'active' | 'expired'
  serverTime: string
  validUntil: string | null
  features: readonly string[]
}
export type Channel = 'wechat-pay' | 'alipay' | 'apple-iap' | 'huawei-iap' | 'custom'
export interface Offer {
  reference: string
  planId: string
  title: string
  channel: Channel
  amountMinor: number
  currency: string
  billingPeriod: string
  autoRenew: boolean
  cancelGuide: string
  serverTime: string
  validUntil: string
}
export interface OrderStatus {
  reference: string
  state: 'pending' | 'paid' | 'cancelled' | 'refunded' | 'failed'
}
export interface PurchaseRequest {
  planId: string
  channel: Channel
  signal?: AbortSignal
  confirm: (offer: Readonly<Offer>) => boolean | Promise<boolean>
}
export interface MembershipServer {
  status(signal?: AbortSignal): Promise<MembershipStatus>
  /** 只报价，不扣款。reference 由服务端签发，用作此笔操作的幂等标识。 */
  quote?(planId: string, channel: Channel, signal?: AbortSignal): Promise<Offer>
  /** 只读取服务端已验支付回执；不能转用支付 SDK 的 UI 成功回调。 */
  order?(reference: string, signal?: AbortSignal): Promise<OrderStatus>
}
export interface PaymentPresenter {
  /** 由宿主按平台/商品/地区选择合规的原厂渠道并处理 UI。不是验证回执或开通权益的入口。 */
  channel: Channel
  /** 只检查宿主是否可用，不拉起收银台或探测个人账号。未声明表示已显式注册。 */
  isAvailable?(): boolean | Promise<boolean>
  present(reference: string, signal?: AbortSignal, confirmedOffer?: Readonly<Offer>): Promise<void>
}
const channels: readonly Channel[] = ['wechat-pay', 'alipay', 'apple-iap', 'huawei-iap', 'custom']
const id = (s: unknown) => typeof s === 'string' && /^[a-zA-Z0-9._:-]{1,160}$/.test(s)
const text = (s: unknown, n: number) =>
  typeof s === 'string' && s.trim().length > 0 && s.length <= n && !/[\x00-\x1f\x7f]/.test(s)
const time = (s: unknown) =>
  typeof s === 'string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(s) ? Date.parse(s) : NaN
function abort(signal?: AbortSignal) {
  if (signal?.aborted) throw Error('本次操作已取消。')
}
function checked(s: MembershipStatus): MembershipStatus {
  if (
    !s ||
    !text(s.tier, 100) ||
    !['guest', 'active', 'expired'].includes(s.state) ||
    !Number.isFinite(time(s.serverTime)) ||
    (s.validUntil !== null && !Number.isFinite(time(s.validUntil))) ||
    !Array.isArray(s.features) ||
    s.features.length > 128 ||
    !s.features.every(id)
  )
    throw Error('无法核对服务端权益。')
  const expired =
    s.state === 'active' && s.validUntil !== null && time(s.validUntil) <= time(s.serverTime)
  return Object.freeze({
    tier: s.tier,
    state: expired ? 'expired' : s.state,
    serverTime: s.serverTime,
    validUntil: s.validUntil,
    features: Object.freeze(s.state === 'active' && !expired ? [...new Set(s.features)] : []),
  })
}
function offer(q: Offer, planId: string, channel: Channel): Readonly<Offer> {
  if (
    !q ||
    !id(q.reference) ||
    q.planId !== planId ||
    q.channel !== channel ||
    !text(q.title, 160) ||
    !Number.isSafeInteger(q.amountMinor) ||
    q.amountMinor < 0 ||
    !/^[A-Z]{3}$/.test(q.currency) ||
    !text(q.billingPeriod, 80) ||
    typeof q.autoRenew !== 'boolean' ||
    !text(q.cancelGuide, 300) ||
    !Number.isFinite(time(q.serverTime)) ||
    !Number.isFinite(time(q.validUntil)) ||
    time(q.validUntil) <= time(q.serverTime)
  )
    throw Error('服务端报价无效或已过期。')
  return Object.freeze({
    reference: q.reference,
    planId: q.planId,
    title: q.title,
    channel: q.channel,
    amountMinor: q.amountMinor,
    currency: q.currency,
    billingPeriod: q.billingPeriod,
    autoRenew: q.autoRenew,
    cancelGuide: q.cancelGuide,
    serverTime: q.serverTime,
    validUntil: q.validUntil,
  })
}
/** 默认不绑定支付渠道、无自动购买/续费/补单。账号切换时使用新的实例。
 * 例：const membership=createMembership({status:readServerStatus}); await membership.hasAccess('file.upload')。
 */
export function createMembership(server: MembershipServer, presenters?: PaymentPresenter | readonly PaymentPresenter[]) {
  if (!server || typeof server.status !== 'function') throw Error('请提供当前账号的会员状态查询。')
  const registered = new Map<Channel, PaymentPresenter>()
  for (const p of Array.isArray(presenters) ? presenters : presenters ? [presenters as PaymentPresenter] : []) {
    if (!p || !channels.includes(p.channel) || typeof p.present !== 'function' || registered.has(p.channel))
      throw Error('支付渠道无效或重复注册。')
    registered.set(p.channel, p)
  }
  async function enabled(p: PaymentPresenter) {
    try { return !p.isAvailable || (await p.isAvailable()) === true } catch { return false }
  }
  let checkoutSignal: AbortController | null = null
  let busy: symbol | null = null,
    unsettled: string | null = null,
    revision = 0
  const listeners = new Set<() => void>()
  function invalidate() {
    revision++
    checkoutSignal?.abort()
    checkoutSignal = null
    busy = null
    unsettled = null
    for (const cb of [...listeners])
      try {
        cb()
      } catch {
        /* 一个展示组件不影响其他观察者。 */
      }
  }
  async function getStatus(signal?: AbortSignal) {
    const generation = revision
    abort(signal)
    const s = checked(await server.status(signal))
    abort(signal)
    if (revision !== generation) throw Error('权益状态已变更，请重新读取。')
    return s
  }
  function sameAccount(generation: number) {
    if (revision !== generation) throw Error('账号或权益状态已变更，请重新操作。')
  }
  async function getOrder(reference: string, signal?: AbortSignal) {
    const generation = revision
    if (!server.order || !id(reference)) throw Error('未配置订单查询或编号无效。')
    abort(signal)
    const s = await server.order(reference, signal)
    sameAccount(generation)
    abort(signal)
    if (
      !s ||
      s.reference !== reference ||
      !['pending', 'paid', 'cancelled', 'refunded', 'failed'].includes(s.state)
    )
      throw Error('无法核对服务器订单。')
    if (unsettled === reference && s.state !== 'pending') unsettled = null
    return Object.freeze({ reference, state: s.state })
  }
  return {
    getStatus,
    getOrder,
    /** 只列本宿主已配置且有桥的渠道。实际可购买商品仍由当前账户、地区及商店规则决定。 */
    async getChannels(): Promise<readonly Channel[]> {
      const ready = await Promise.all([...registered.values()].map(async p => (await enabled(p)) ? p.channel : null))
      return Object.freeze(ready.filter((v): v is Channel => v !== null))
    },
    invalidate,
    getRevision: () => revision,
    subscribe(listener: () => void) {
      const cb = () => listener()
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    async isActive(signal?: AbortSignal) {
      return (await getStatus(signal)).state === 'active'
    },
    async hasAccess(feature: string, signal?: AbortSignal) {
      if (!id(feature)) throw Error('权益名称无效。')
      return (await getStatus(signal)).features.includes(feature)
    },
    /** 已交接但回执未知只返回 pending；不会重新扣款、自动切渠道或在客户端发放权益。 */
    async checkout({ planId, channel, confirm, signal: callerSignal }: PurchaseRequest) {
      if (!id(planId) || !channels.includes(channel) || typeof confirm !== 'function')
        throw Error('需明确计划、渠道与确认操作。')
      const presenter = registered.get(channel)
      if (!server.quote || !server.order || !presenter)
        throw Error('该渠道未开放；不会切换其他支付方式。')
      abort(callerSignal)
      if (busy || unsettled) throw Error('请先核对上次操作状态，不重复发起。')
      const generation = revision, action = Symbol('checkout'), controller = new AbortController()
      const cancel = () => controller.abort()
      const signal = controller.signal
      busy = action
      checkoutSignal = controller
      callerSignal?.addEventListener('abort', cancel, {once:true})
      try {
        if (presenter.isAvailable && !(await enabled(presenter))) throw Error('该设备不可用此支付渠道，不会切换其他方式。')
        sameAccount(generation)
        abort(signal)
        const q = offer(await server.quote(planId, channel, signal), planId, channel)
        sameAccount(generation)
        abort(signal)
        const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
          start = now()
        const allowed = await confirm(q)
        sameAccount(generation)
        abort(signal)
        if (allowed !== true) return { reference: q.reference, state: 'cancelled' as const }
        if (now() - start >= time(q.validUntil) - time(q.serverTime))
          throw Error('报价已过期。请重新查看。')
        unsettled = q.reference
        try {
          await presenter.present(q.reference, signal, q)
        } catch (error) {
          if (error instanceof CheckoutNotPresented) {
            sameAccount(generation)
            if (unsettled === q.reference) unsettled = null
            throw error
          }
          /* 展示异常也可能服务端已受理，仅查询服务器。 */
        }
        sameAccount(generation)
        try {
          return await getOrder(q.reference, signal)
        } catch {
          sameAccount(generation)
          return { reference: q.reference, state: 'pending' as const }
        }
      } finally {
        callerSignal?.removeEventListener('abort', cancel)
        if (checkoutSignal === controller) checkoutSignal = null
        if (busy === action) busy = null
      }
    },
    /** 当前实例尚未结算的订单号，用于明确查询。跨进程恢复必须从服务端获取本人订单。 */
    getPendingReference() {
      return unsettled
    },
  }
}

export { createAccount } from './account.ts'
export type { AccountService, AccountView, Viewer } from './account.ts'

export { createMemberCenter } from './center.ts'
export type { MemberOverview, Plan, Allowance, BillingRow, DeviceSession } from './center.ts'
export { createSubscription } from './subscription.ts'
export type { SubscriptionView, SubscriptionAction, SubscriptionIntent, SubscriptionService } from './subscription.ts'

export {createMemberBenefits} from './benefits.ts'
export type {BenefitsService,BenefitView,Coupon,MemberActionService,MemberIntent,MemberReceipt} from './benefits.ts'
