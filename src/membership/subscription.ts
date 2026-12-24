/** 订阅维护（停止自动续订/官方渠道恢复）。绝不把客户端回调当成已恢复权益，也不代为重新扣款。 */
export type SubscriptionAction = 'cancel-renewal'|'restore'
export type SubscriptionView = Readonly<{state:'none'|'active'|'expired'; autoRenew:boolean; endAt:string|null}>
export type SubscriptionIntent = Readonly<{ticket:string; action:SubscriptionAction; title:string; explanation:string; serverTime:string; expiresAt:string}>
export interface SubscriptionService {
  status(signal?:AbortSignal): Promise<SubscriptionView>
  /** 服务端绑定当前会话、动作和一次性 ticket；不得在准备时改动订阅。 */
  prepare(action:SubscriptionAction,signal?:AbortSignal): Promise<SubscriptionIntent>
  /** 使用同一个 ticket 幂等执行本次明确确认的动作。需要系统收据时由应用调用官方宿主。 */
  apply(ticket:string,signal?:AbortSignal): Promise<void>
  /** 服务器独立核准此次动作；pending 不能解释为已取消/恢复。 */
  receipt(ticket:string,signal?:AbortSignal): Promise<{ticket:string;state:'pending'|'applied'|'rejected'}>
}
const stamp=(x:unknown)=>typeof x==='string'&&/T.+(?:Z|[+-]\d\d:\d\d)$/.test(x)?Date.parse(x):NaN
const ref=(x:unknown)=>typeof x==='string'&&/^[a-zA-Z0-9._:-]{1,128}$/.test(x)
const label=(x:unknown,n:number)=>typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[\u0000-\u001f\u007f]/.test(x)
function safeView(v:SubscriptionView):SubscriptionView {
  if(!v||!['none','active','expired'].includes(v.state)||typeof v.autoRenew!=='boolean'||(v.endAt!==null&&!Number.isFinite(stamp(v.endAt)))||(v.state==='none'&&v.autoRenew))throw Error('无效的服务端订阅状态。')
  return Object.freeze({state:v.state,autoRenew:v.autoRenew,endAt:v.endAt})
}
/** 例：await subscription.cancel(intent=>confirmInMyUI(intent.explanation))。未确认不执行；断网只返回待核对的 ticket。 */
export function createSubscription(service:SubscriptionService) {
  let rev=0,pending:string|null=null,busy:symbol|null=null
  function same(r:number,s?:AbortSignal){if(rev!==r||s?.aborted)throw Error('账号已切换或操作已取消。')}
  async function getStatus(signal?:AbortSignal) {const r=rev;same(r,signal);const v=await service.status(signal);same(r,signal);return safeView(v)}
  async function getReceipt(ticket:string,signal?:AbortSignal){
    if(!ref(ticket))throw Error('无效的订阅操作编号。')
    const r=rev;same(r,signal);const v=await service.receipt(ticket,signal);same(r,signal)
    if(!v||v.ticket!==ticket||!['pending','applied','rejected'].includes(v.state))throw Error('服务端未核对订阅回执。')
    if(ticket===pending && v.state!=='pending')pending=null
    return Object.freeze({ticket,state:v.state})
  }
  async function act(action:SubscriptionAction,confirm:(v:SubscriptionIntent)=>boolean|Promise<boolean>,signal?:AbortSignal) {
    if(typeof confirm!=='function')throw Error('需确认操作的具体影响。')
    const r=rev;same(r,signal);if(pending||busy)throw Error('已有订阅操作，请先核对。')
    const task=Symbol('subscription');busy=task
    try{
      const raw=await service.prepare(action,signal);same(r,signal)
      if(!raw||raw.action!==action||!ref(raw.ticket)||!label(raw.title,120)||!label(raw.explanation,600)||!Number.isFinite(stamp(raw.serverTime))||!Number.isFinite(stamp(raw.expiresAt))||stamp(raw.expiresAt)<=stamp(raw.serverTime))throw Error('无效或过期的订阅操作。')
      const data=Object.freeze({ticket:raw.ticket,action,title:raw.title,explanation:raw.explanation,serverTime:raw.serverTime,expiresAt:raw.expiresAt})
      const clock=()=>typeof performance!=='undefined'?performance.now():Date.now(),start=clock()
      const approved=await confirm(data);same(r,signal)
      if(approved!==true)return Object.freeze({state:'declined' as const})
      if(clock()-start>=stamp(data.expiresAt)-stamp(data.serverTime))throw Error('请重新获取订阅操作。')
      pending=data.ticket
      try{await service.apply(data.ticket,signal)} catch{/* 可能服务已受理：绝不自动重发，只查询。 */}
      same(r)
      try{return await getReceipt(data.ticket,signal)}catch{same(r);return Object.freeze({ticket:data.ticket,state:'pending' as const})}
    }finally{if(busy===task)busy=null}
  }
  return {getStatus,getReceipt,getPending:()=>pending,invalidate:()=>{rev++;busy=null;pending=null},
    cancel:(confirm:(v:SubscriptionIntent)=>boolean|Promise<boolean>,signal?:AbortSignal)=>act('cancel-renewal',confirm,signal),
    restore:(confirm:(v:SubscriptionIntent)=>boolean|Promise<boolean>,signal?:AbortSignal)=>act('restore',confirm,signal)}
}
