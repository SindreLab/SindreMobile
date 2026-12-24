/** 当前账号的只读会员中心。服务端决定可用栏目；没有接入的栏目与真实空列表分开表示。 */
export type Plan = Readonly<{
  id: string; title: string; amountMinor: number; currency: string; period: string; autoRenew: boolean; cancelGuide: string
}>
export type Allowance = Readonly<{ id: string; title: string; used: number; limit: number | null; unit: string }>
export type BillingRow = Readonly<{ reference: string; state: 'pending'|'paid'|'cancelled'|'refunded'|'failed'; amountMinor: number; currency: string }>
export type DeviceSession = Readonly<{ id: string; title: string; current: boolean; createdAt: string; expiresAt: string }>
export type MemberOverview = Readonly<{
  serverTime: string; plans: readonly Plan[] | null; usage: readonly Allowance[] | null;
  points: number | null; orders: readonly BillingRow[] | null; sessions: readonly DeviceSession[] | null
}>
type Row = Record<string,unknown>
const states = ['pending','paid','cancelled','refunded','failed'] as const
const invalid = (): never => { throw Error('无法核对账户服务返回的栏目。') }
const object = (x:unknown): Row => x && typeof x === 'object' && !Array.isArray(x) ? x as Row : invalid()
const label = (x:unknown,max=160): string => typeof x==='string' && x.trim().length>0 && x.length<=max && !/[\u0000-\u001f\u007f]/.test(x) ? x : invalid()
const id = (x:unknown): string => typeof x==='string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(x) ? x : invalid()
const natural = (x:unknown): number => typeof x==='number' && Number.isSafeInteger(x) && x>=0 ? x : invalid()
const bool = (x:unknown): boolean => typeof x==='boolean' ? x : invalid()
const money = (x:unknown): string => typeof x==='string' && /^[A-Z]{3}$/.test(x) ? x : invalid()
const instant = (x:unknown): string => typeof x==='string' && /^\d{4}-\d\d-\d\dT.+(?:Z|[+-]\d\d:\d\d)$/.test(x) && Number.isFinite(Date.parse(x)) ? x : invalid()
function rows<T>(x: unknown, fold:(r:Row)=>T, key:(v:T)=>string): readonly T[] | null {
  if(x===null) return null
  if(!Array.isArray(x)||x.length>100) return invalid()
  const result=x.map(v=>Object.freeze(fold(object(v))) as T)
  if(new Set(result.map(key)).size!==result.length) return invalid()
  return Object.freeze(result)
}
function overview(raw: unknown): MemberOverview {
  const s=object(raw)
  const plans=rows(s.plans,p=>({id:id(p.id),title:label(p.title),amountMinor:natural(p.amountMinor),currency:money(p.currency),period:label(p.period,80),autoRenew:bool(p.autoRenew),cancelGuide:label(p.cancelGuide,300)}),p=>p.id)
  const usage=rows(s.usage,u=>({id:id(u.id),title:label(u.title),used:natural(u.used),limit:u.limit===null?null:natural(u.limit),unit:label(u.unit,24)}),u=>u.id)
  const orders=rows(s.orders,o=>{
    if(!states.includes(o.state as BillingRow['state'])) return invalid()
    return {reference:id(o.reference),state:o.state as BillingRow['state'],amountMinor:natural(o.amountMinor),currency:money(o.currency)}
  },o=>o.reference)
  const sessions=rows(s.sessions,v=>{
    const createdAt=instant(v.createdAt),expiresAt=instant(v.expiresAt)
    if(Date.parse(expiresAt)<=Date.parse(createdAt)) return invalid()
    return {id:id(v.id),title:label(v.title),current:bool(v.current),createdAt,expiresAt}
  },v=>v.id)
  if(sessions && sessions.filter(v=>v.current).length>1) return invalid()
  return Object.freeze({serverTime:instant(s.serverTime),plans,usage,orders,sessions,points:s.points===null?null:natural(s.points)})
}
/** 一屏只发一次已鉴权读取。退出或切换用户时调用 invalidate() 丢弃已发出的旧响应，不在本机缓存账户资料。
 * 例：const center=createMemberCenter(signal=>api.getMyOverview(signal)); const view=await center.getOverview()。
 */
export function createMemberCenter(read:(signal?:AbortSignal)=>Promise<unknown>) {
  if(typeof read!=='function') throw Error('请配置当前登录账号的 HTTPS 会员中心服务。')
  let version=0
  const getOverview=async(signal?:AbortSignal)=>{
    const revision=version
    if(signal?.aborted) throw Error('读取已取消。')
    const value=await read(signal)
    if(version!==revision || signal?.aborted) throw Error('账号已切换或读取已取消。')
    return overview(value)
  }
  return {
    getOverview, invalidate:()=>{version++},
    getPlans:async(s?:AbortSignal)=>(await getOverview(s)).plans,
    getUsage:async(s?:AbortSignal)=>(await getOverview(s)).usage,
    getOrders:async(s?:AbortSignal)=>(await getOverview(s)).orders,
    getBalance:async(s?:AbortSignal)=>(await getOverview(s)).points,
    getSessions:async(s?:AbortSignal)=>(await getOverview(s)).sessions,
  }
}
