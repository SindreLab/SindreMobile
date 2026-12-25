import type { Offer,PaymentPresenter } from './index.ts'
import { beforePresentation,matchOffer,CheckoutNotPresented } from './checkout-guard.ts'

type ProductKind = 'consumable' | 'non-consumable' | 'auto-renewable' | 'non-renewable'
export interface AppleTicket {
  reference: string; planId:string; productId: string; accountToken: string; kind: ProductKind
  /** 用户所见当前店面标准价格；十进制主货币单位字符串，不以浮点数比较。 */
  price: string; currency: string
}
export type AppleEvidence = Readonly<{productId:string; accountToken:string; transactionId:string; signedTransaction:string}>
export interface AppleStoreHost {
  available(): Promise<boolean>
  prepare(productId:string,kind:ProductKind,price:string,currency:string): Promise<string>
  purchase(handle:string,accountToken:string): Promise<unknown>
  discard(handle:string): Promise<void>
  unfinished(accountToken:string):Promise<unknown>
  finish(transactionId:string,productId:string,accountToken:string):Promise<boolean>
  addListener?(name:'onSindreStoreUpdates',cb:()=>void):{remove():void}
}
export interface AppleStoreOptions {
  getTicket:(reference:string,signal?:AbortSignal)=>Promise<AppleTicket>
  /** 仅本人已认证服务端。校验 Apple 签名、商品、金额、账号绑定及已履约，再按交易号幂等回执。 */
  deliver:(input:{reference:string|null; evidence:AppleEvidence},signal?:AbortSignal)=>
    Promise<{delivered:boolean;transactionId:string;accountToken:string}>
  host?:AppleStoreHost|null
}
const id=(s:unknown): s is string=>typeof s==='string'&&/^[\w.:-]{1,160}$/.test(s)
const uuid=(s:unknown): s is string=>typeof s==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(s)
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'
const check=(s?:AbortSignal)=>{if(s?.aborted)throw Error('本次操作已取消。')}
function proof(raw:unknown, owner:string, sku?:string):AppleEvidence {
  if(!obj(raw)||raw.state!=='verified'||!id(raw.productId)||(sku!==undefined&&sku!==raw.productId)||
    !uuid(raw.accountToken)||raw.accountToken.toLowerCase()!==owner.toLowerCase()||
    typeof raw.transactionId!=='string'||!/^\d{1,20}$/.test(raw.transactionId)||
    typeof raw.signedTransaction!=='string'||raw.signedTransaction.length>256*1024||
    !/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+$/.test(raw.signedTransaction))
    throw Error('未收到属于本账号/商品的 StoreKit 已验证交易。')
  return Object.freeze({productId:raw.productId,accountToken:raw.accountToken,transactionId:raw.transactionId,signedTransaction:raw.signedTransaction})
}
/** StoreKit 2。业务层只能请求系统收银台和提交苹果返回的原始收据；不能以本机回调发权。 */
export function createApplePaymentPresenter(options:AppleStoreOptions) {
  const h=options.host
  const available=async() => !!h && await h.available()===true
  async function settle(reference:string|null,p:AppleEvidence,signal?:AbortSignal) {
    check(signal)
    const ack=await options.deliver({reference,evidence:p},signal);check(signal)
    if(ack?.delivered!==true||ack.transactionId!==p.transactionId||!uuid(ack.accountToken)||
      ack.accountToken.toLowerCase()!==p.accountToken.toLowerCase())
      throw Error('本人服务端尚未确认该交易已履约；保留苹果待处理交易。')
    if(!await h!.finish(p.transactionId,p.productId,p.accountToken))
      throw Error('未确认此交易已在商店完成，请重新核对；不要重新购买。')
  }
  return {
    channel:'apple-iap' as const,
    isAvailable:available,
    async present(reference:string,signal?:AbortSignal,q?:Readonly<Offer>) {
      const {t,handle}=await beforePresentation(async()=>{
      check(signal)
      if(!id(reference)||!await available())throw Error('此宿主没有可用的 StoreKit。')
      check(signal)
      const t=await options.getTicket(reference,signal);check(signal)
      if(!t||t.reference!==reference||!id(t.productId)||!uuid(t.accountToken)||
        !['consumable','non-consumable','auto-renewable','non-renewable'].includes(t.kind)||
        !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/.test(t.price)||!/^[A-Z]{3}$/.test(t.currency))
        throw Error('苹果商品或账户参数与报价不符。')
      // StoreKit 商品查询可能跨越登出；拆开准备和展示，在真正弹出前再次检查。
      matchOffer(q,t,t.price,t.kind==='auto-renewable')
      const handle=await h!.prepare(t.productId,t.kind,t.price,t.currency)
      if(!id(handle)) throw Error('苹果没有返回可用的商品句柄。')
      return {t,handle}
      })
      let r:unknown
      try { if(signal?.aborted)throw new CheckoutNotPresented('账号已变更或用户已取消；未打开 App Store。'); r=await h!.purchase(handle,t.accountToken) }
      finally { try { await h!.discard(handle) } catch { /* 原生句柄亦有过期时间。 */ } }
      check(signal)
      if(obj(r)&&(r.state==='pending'||r.state==='cancelled'))return
      await settle(reference,proof(r,t.accountToken,t.productId),signal)
    },
    /** 查询本账户未完成交易，不重购、不主动唤起登录。每次最多 25 条，已交付才 finish。 */
    async recoverUnfinished(accountToken:string,signal?:AbortSignal) {
      check(signal)
      if(!uuid(accountToken)||!h) throw Error('需要本人服务端分配的 appAccountToken 和 StoreKit 宿主。')
      const page=await h.unfinished(accountToken);check(signal)
      if(!obj(page)||!Array.isArray(page.transactions)||page.transactions.length>25||
         typeof page.hasMore!=='boolean')throw Error('无法读取苹果未完成交易。')
      let finished=0
      const unique=new Set<string>()
      for(const raw of page.transactions) {
        const p=proof(raw,accountToken)
        if(unique.has(p.transactionId))continue
        unique.add(p.transactionId)
        await settle(null,p,signal);finished++
      }
      return {finished,hasMore:page.hasMore}
    },
    /** 监听商店状态变更，不传账号/订单数据；退出账号时移除监听。 */
    onTransactionsChanged(callback:()=>void) {
      if(typeof callback!=='function'||!h?.addListener)throw Error('当前宿主没有 StoreKit 通知。')
      const subscription=h.addListener('onSindreStoreUpdates',callback)
      return ()=>subscription.remove()
    },
  } satisfies PaymentPresenter & {recoverUnfinished:(accountToken:string,signal?:AbortSignal)=>Promise<{finished:number;hasMore:boolean}>;onTransactionsChanged:(f:()=>void)=>()=>void}
}
