import type { Offer, PaymentPresenter } from './index.ts'
import { beforePresentation, matchOffer, CheckoutNotPresented } from './checkout-guard.ts'

type Ticket<Details> = (reference: string, signal?: AbortSignal) => Promise<{reference: string} & Details>
const row = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9._:-]{1,160}$/.test(v)
const currency = (v: unknown): v is string => typeof v === 'string' && /^[A-Z]{3}$/.test(v)
const data = (v: unknown,n: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= n && !/[\x00-\x1f\x7f]/.test(v)
const active = (signal?: AbortSignal) => { if(signal?.aborted) throw Error('本次操作已取消。') }
function matching(ticket: unknown, reference: string) {
  if(!id(reference) || !row(ticket) || ticket.reference !== reference) throw Error('订单与渠道参数不匹配。')
}
type AliHost = { alipay(order: string): Promise<unknown> }
/** 支付宝原生 App Pay。只传后台为本笔订单签发的完整串；原厂收银结果不会直接开权益。 */
export function createAlipayPresenter(options: {
  host?: AliHost | null
  getTicket: Ticket<{ signedOrder: string; planId:string; currency:string }>
}): PaymentPresenter {
  const host = options.host
  return {
    channel: 'alipay',
    isAvailable: () => typeof host?.alipay === 'function',
    async present(reference,signal,q) {
      const signed=await beforePresentation(async()=>{
      active(signal)
      if(!host?.alipay) throw Error('未配置支付宝 App Pay 宿主。')
      const t = await options.getTicket(reference,signal)
      active(signal); matching(t,reference)
      // 只让支付宝 App Pay 合约进入厂商桥；不解析或重编码签名，不拼外部 URL。
      if(!data(t.signedOrder,64*1024) || !/(?:^|&)method=alipay\.trade\.app\.pay(?:&|$)/.test(t.signedOrder) ||
         !/(?:^|&)sign=[^&]+(?:&|$)/.test(t.signedOrder)) throw Error('未收到已签发的 App Pay 参数。')
      if(q) {
        // 对照签名串中的原交易金额；仅核对公开字段，不重排编码、不以客户端验票。
        const form=new URLSearchParams(t.signedOrder)
        if(form.getAll('biz_content').length!==1||form.getAll('method').length!==1||form.get('method')!=='alipay.trade.app.pay')
          throw Error('缺少唯一的 App Pay 商品参数。')
        const business:unknown=JSON.parse(form.get('biz_content')!)
        if(!row(business)||typeof business.total_amount!=='string'||t.currency!==(business.trans_currency||'CNY'))
          throw Error('不支持当前币种/金额说明。')
        matchOffer(q,t,business.total_amount,false) // 支持普通 App Pay，不在付款时偷偷签代扣协议。
      }
      return t.signedOrder
      })
      if(signal?.aborted)throw new CheckoutNotPresented('账号已变更或用户已取消；未打开支付宝。')
      await host!.alipay(signed)
    },
  }
}

export type HuaweiPurchaseTicket = {
  planId: string; productId: string; priceType: 0|1|2; currency: string; priceMicros: number; binding: string
}
export type HuaweiEvidence = Readonly<{rawPurchase: string; signature: string; signatureAlgorithm?: string}>
export type HuaweiDelivery = { delivered: boolean; reference: string; orderId: string }
/** SDK 运行时实际返回原始签名字符串；旧版插件的 TS 声明把它误标成对象。不得将对象重新 JSON 序列化用于验票。 */
type Hms = {
  obtainProductInfo(input:{priceType:number;skuIds:string[]}):Promise<unknown>
  createPurchaseIntent(input:{priceType:number;productId:string;developerPayload:string}):Promise<unknown>
  consumeOwnedPurchase?(input:{purchaseToken:string}):Promise<unknown>
  obtainOwnedPurchases?(input:{priceType:number;continuationToken?:string}):Promise<unknown>
}
function hmsHost(value: unknown): Hms | null {
  const object = value as Hms | null
  return object && typeof object.obtainProductInfo === 'function' && typeof object.createPurchaseIntent === 'function' ? object : null
}
function huaweiProof(raw: unknown, signature: unknown, alg: unknown, product: string, binding: string) {
  // 签名覆盖收到的原字符串；允许合法 JSON 中的缩进/换行，绝不重编码用于验票。
  if (typeof raw!=='string' || !raw.length || raw.length>128*1024 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(raw) || !data(signature,16*1024) || (alg != null && !data(alg,100))) throw Error('缺少原始商店回执。')
  let rec: unknown; try { rec = JSON.parse(raw) } catch { throw Error('商店回执不可读。') }
  // 这里仅筛掉错订单，真正的验签、验 SKU/价格/账户及幂等发货全部由商户服务端完成。
  if(!row(rec) || rec.productId!==product || rec.developerPayload!==binding || !id(rec.orderId) || !data(rec.purchaseToken,8192)) return null
  return {orderId:rec.orderId,token:rec.purchaseToken,evidence:{rawPurchase:raw,signature,...(typeof alg==='string'?{signatureAlgorithm:alg}:{})}}
}
/** 华为 Android IAP：按需传官方 @hmscore/react-native-hms-iap。无 HMS/账号/商品时不改其他渠道。 */
export function createHuaweiPaymentPresenter(options:{
  host?: unknown
  getTicket: Ticket<HuaweiPurchaseTicket>
  deliver: (reference:string,evidence:HuaweiEvidence,signal?:AbortSignal)=>Promise<HuaweiDelivery>
}) {
  const h=hmsHost(options.host)
  async function ticket(reference:string,signal?:AbortSignal) {
    active(signal)
    if(!h) throw Error('本机没有华为 IAP 宿主。')
    const t=await options.getTicket(reference,signal); active(signal); matching(t,reference)
    if(!id(t.productId) || !id(t.binding) || t.binding.length>127 || ![0,1,2].includes(t.priceType) ||
       !currency(t.currency) || !Number.isSafeInteger(t.priceMicros) || t.priceMicros<0) throw Error('华为商品配置无效。')
    if(t.priceType===0 && typeof h.consumeOwnedPurchase!=='function') throw Error('此宿主未接消耗品交付后的确认。')
    return t
  }
  async function report(reference:string,t:HuaweiPurchaseTicket,r:NonNullable<ReturnType<typeof huaweiProof>>,signal?:AbortSignal) {
    active(signal)
    const ack=await options.deliver(reference,r.evidence,signal); active(signal)
    if(ack?.delivered!==true || ack.reference!==reference || ack.orderId!==r.orderId) throw Error('商户尚未确认对应的订单已经交付。')
    if(t.priceType===0) {
      const out=await h!.consumeOwnedPurchase!({purchaseToken:r.token})
      if(!row(out) || out.returnCode!==0) throw Error('平台尚未确认消耗；不要再购买。')
    }
  }
  return {
    channel:'huawei-iap' as const,
    isAvailable:()=>!!h,
    async present(reference:string,signal?:AbortSignal,q?:Readonly<Offer>) {
      const t=await beforePresentation(async()=>{
      const t=await ticket(reference,signal)
      const micros=String(t.priceMicros).padStart(7,'0')
      matchOffer(q,t,micros.slice(0,-6)+'.'+micros.slice(-6),t.priceType===2)
      const info=await h!.obtainProductInfo({priceType:t.priceType,skuIds:[t.productId]}); active(signal)
      if(!row(info)||info.returnCode!==0||!Array.isArray(info.productInfoList)||
         !info.productInfoList.some((v:unknown)=>row(v)&&v.productId===t.productId&&v.priceType===t.priceType&&
           v.currency===t.currency && (v.microsPrice===t.priceMicros || v.microsPrice===String(t.priceMicros))))
        throw new CheckoutNotPresented('华为商店价格或商品与确认报价不同。')
      return t
      })
      if(signal?.aborted)throw new CheckoutNotPresented('账号已变更或用户已取消；未打开华为收银台。')
      const r=await h!.createPurchaseIntent({priceType:t.priceType,productId:t.productId,developerPayload:t.binding}); active(signal)
      if(!row(r) || r.returnCode!==0) throw Error('华为收银台未确认。')
      const proof=huaweiProof(r.inAppPurchaseData,r.inAppDataSignature,r.signatureAlgorithm,t.productId,t.binding)
      if(!proof) throw Error('回执与当前报价不匹配。')
      await report(reference,t,proof,signal)
    },
    /** 明确核对单笔已有订单；只读购买记录、幂等交付已核准权益，不会启动新购买。 */
    async recoverOrder(reference:string,signal?:AbortSignal) {
      const t=await ticket(reference,signal)
      if(!h?.obtainOwnedPurchases) throw Error('此宿主未接原厂已购查询。')
      let cursor: string|undefined
      const seen=new Set<string>()
      do {
        active(signal)
        const page=await h.obtainOwnedPurchases({priceType:t.priceType,...(cursor?{continuationToken:cursor}:{})})
        active(signal)
        if(!row(page)||page.returnCode!==0||!Array.isArray(page.inAppPurchaseDataList)||!Array.isArray(page.inAppSignature)||
           page.inAppPurchaseDataList.length!==page.inAppSignature.length) throw Error('商店没有返回可核对的购买记录。')
        for(const [i,raw] of page.inAppPurchaseDataList.entries()) {
          const proof=huaweiProof(raw,page.inAppSignature[i],page.signatureAlgorithm,t.productId,t.binding)
          if(proof) { await report(reference,t,proof,signal); return true }
        }
        const next=page.continuationToken
        if(next!=null && next!=='' && (!data(next,4096)||seen.has(next)||seen.size>=100)) throw Error('未读完商店记录，请稍后重试。')
        cursor=typeof next==='string' && next.length>0?next:undefined
        if(cursor)seen.add(cursor)
      }while(cursor)
      return false
    },
  } satisfies PaymentPresenter & {recoverOrder:(reference:string,signal?:AbortSignal)=>Promise<boolean>}
}
