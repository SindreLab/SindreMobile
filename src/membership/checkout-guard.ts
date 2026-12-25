import type { Offer } from './index.ts'

/** 明确尚未打开厂商收银台时使用；已经交给厂商的失败不得归为此类。 */
export class CheckoutNotPresented extends Error {}
export async function beforePresentation<T>(work:()=>Promise<T>):Promise<T>{
  try { return await work() } catch(e) {
    if(e instanceof CheckoutNotPresented) throw e
    throw new CheckoutNotPresented('未打开收银台。请重新核对商品、网络或账号。')
  }
}
/** ISO 4217 最小单位：只用整数和十进制文本，不把金额转换成二进制浮点数。 */
export function matchOffer(q:Readonly<Offer>|undefined,t:{reference:string;planId:string;currency:string},price:string,renew:boolean){
  if(!q)return // 显式底层 presenter 可独立使用；createMembership 总是传用户已确认的报价。
  const digits=new Intl.NumberFormat('en',{style:'currency',currency:q.currency}).resolvedOptions().maximumFractionDigits
  if(typeof digits!=='number'||digits>6||!Number.isSafeInteger(q.amountMinor)||q.amountMinor<0||
    t.reference!==q.reference||t.planId!==q.planId||t.currency!==q.currency||renew!==q.autoRenew||
    !/^(?:0|[1-9]\d{0,15})(?:\.\d{1,6})?$/.test(price))throw new CheckoutNotPresented('商品与用户确认的报价不同。')
  const [whole,frac='']=price.split('.')
  // 比较最小单位十进制文本，不要求旧版 JS 宿主支持 BigInt。
  const units=(whole+frac.slice(0,digits).padEnd(digits,'0')).replace(/^0+(?=\d)/,'')
  if(/[^0]/.test(frac.slice(digits)) || units!==String(q.amountMinor))
    throw new CheckoutNotPresented('渠道金额与用户确认的报价不同。')
}
