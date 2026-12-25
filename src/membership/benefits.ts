/** 本人账户活动和积分由宿主决定。客户端只负责确认、提交和核对回执，不自行发奖或修改会话。 */
export type MemberAction = 'check-in'|'claim-coupon'|'accept-invitation'|'revoke-session'|'delete-account'
export type Operation<A extends MemberAction=MemberAction> = Readonly<{action:A;target:string|null}>
export type MemberIntent<A extends MemberAction=MemberAction> = Operation<A> & Readonly<{
  accountId:string;ticket:string;title:string;explanation:string;serverTime:string;expiresAt:string
}>
export type MemberReceipt<A extends MemberAction=MemberAction> = Operation<A> & Readonly<{
  accountId:string;ticket:string;state:'pending'|'applied'|'rejected'
}>
export type Consent<A extends MemberAction=MemberAction> = (intent:MemberIntent<A>)=>boolean|Promise<boolean>
export interface MemberActionService<A extends MemberAction> {
  /** 只读预览。同一 ticket 在服务器绑定本人、动作、目标和有效期。 */
  prepare(op:Operation<A>,signal?:AbortSignal):Promise<MemberIntent<A>>
  /** 即使重复收到 ticket，服务端也只能执行一次。 */
  apply(ticket:string,signal?:AbortSignal):Promise<void>
  receipt(ticket:string,signal?:AbortSignal):Promise<MemberReceipt<A>>
}
const id=(x:unknown):x is string=>typeof x==='string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(x)
const label=(x:unknown,n:number):x is string=>typeof x==='string' && x.trim().length>0 && x.length<=n && !/[\x00-\x1f\x7f]/.test(x)
const instant=(x:unknown):x is string=>typeof x==='string' && /^\d{4}-\d\d-\d\dT.+(?:Z|[+-]\d\d:\d\d)$/.test(x)&&Number.isFinite(Date.parse(x))
const nat=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0
const clock=()=>typeof performance!=='undefined'?performance.now():Date.now()
const same=(a:Operation,b:Operation)=>a.action===b.action&&a.target===b.target
/** @internal 复用同一确认流程；每个实例只允许所属模块的动作。 */
export function createConfirmedActions<A extends MemberAction>(owner:string,service:MemberActionService<A>,actions:readonly A[]) {
  if(!id(owner))throw Error('需要已登录用户的公开编号。')
  const allowed=new Set(actions),controllers=new Set<AbortController>()
  let pending:(Operation<A>&{ticket:string})|null=null, busy=false, closed=false
  function check(s?:AbortSignal){if(closed||s?.aborted)throw Error('账号已关闭或操作已取消。')}
  function op(v:Operation<A>):Operation<A>{
    if(!v||!allowed.has(v.action)||((v.action==='check-in'||v.action==='delete-account')?v.target!==null:!id(v.target)))
      throw Error('账户操作或目标无效。')
    return Object.freeze({action:v.action,target:v.target})
  }
  async function session<T>(fn:(s:AbortSignal)=>Promise<T>,s?:AbortSignal):Promise<T>{
    check(s)
    const c=new AbortController(),end=()=>c.abort()
    controllers.add(c);s?.addEventListener('abort',end,{once:true})
    try{return await fn(c.signal)}finally{controllers.delete(c);s?.removeEventListener('abort',end)}
  }
  async function read(ticket:string,s:AbortSignal,expected?:Operation<A>):Promise<MemberReceipt<A>>{
    check(s);if(!id(ticket))throw Error('无效的回执编号。')
    const r=await service.receipt(ticket,s); check(s)
    if(!r||r.ticket!==ticket||r.accountId!==owner||!['pending','applied','rejected'].includes(r.state))throw Error('服务端回执不属于本账户或此操作。')
    const v=op(r)
    if((expected && !same(expected,v))||(ticket===pending?.ticket && !same(pending,v)))throw Error('回执目标与已确认操作不同。')
    if(ticket===pending?.ticket && r.state!=='pending')pending=null
    return Object.freeze({...v,accountId:owner,ticket,state:r.state})
  }
  async function act(raw:Operation<A>,ask:Consent<A>,signal?:AbortSignal){
    check(signal);const v=op(raw)
    if(typeof ask!=='function')throw Error('请显示此操作的影响并明确确认。')
    if(busy||pending)throw Error('请先核对上次操作，不会重复提交。')
    busy=true
    try{return await session(async s=>{
      const start=clock(),t=await service.prepare(v,s);check(s)
      if(!t||t.accountId!==owner||!same(t,v)||!id(t.ticket)||!label(t.title,120)||!label(t.explanation,800)||
        !instant(t.serverTime)||!instant(t.expiresAt))throw Error('无法核对本账户的操作说明。')
      const max=Date.parse(t.expiresAt)-Date.parse(t.serverTime)
      if(max<=0||clock()-start>=max)throw Error('操作确认已过期。')
      const intent:MemberIntent<A>=Object.freeze({...v,ticket:t.ticket,accountId:owner,title:t.title,explanation:t.explanation,serverTime:t.serverTime,expiresAt:t.expiresAt})
      const ok=await ask(intent);check(s)
      if(ok!==true)return Object.freeze({state:'declined' as const})
      if(clock()-start>=max)throw Error('操作确认已过期，请重新查看。')
      const ticket=intent.ticket; pending=Object.freeze({...v,ticket})
      try{await service.apply(ticket,s)}catch{/* 可能已受理，只查原回执，不重放。 */}
      check()
      try{return await read(ticket,s,v)}catch{check();return Object.freeze({...v,accountId:owner,ticket,state:'pending' as const})}
    },signal)}finally{busy=false}
  }
  return {act,getPending:()=>pending,getReceipt:(ticket:string,s?:AbortSignal)=>session(signal=>read(ticket,signal),s),
    close(){closed=true;pending=null;for(const c of controllers)c.abort();controllers.clear()}}
}

type BenefitAction=Exclude<MemberAction,'delete-account'>
export type Coupon=Readonly<{id:string;title:string;state:'available'|'claimed'|'used'|'expired';expiresAt:string|null}>
export type BenefitView=Readonly<{
  accountId:string;serverTime:string;points:number|null;checkIn:'available'|'checked-in'|null;coupons:readonly Coupon[]|null
  invitation:Readonly<{displayCode:string;acceptedCount:number}>|null
  devices:Readonly<{active:number;limit:number|null}>|null
}>
export interface BenefitsService extends MemberActionService<BenefitAction>{status(signal?:AbortSignal):Promise<BenefitView>}
function publicView(v:BenefitView,owner:string):BenefitView{
  const no=():never=>{throw Error('会员活动未返回可信的本人资料。')}
  if(!v||v.accountId!==owner||!instant(v.serverTime)||(v.points!==null&&!nat(v.points))||![null,'available','checked-in'].includes(v.checkIn))return no()
  if(v.coupons!==null&&(!Array.isArray(v.coupons)||v.coupons.length>150))return no()
  const ids=new Set<string>(), coupons=v.coupons===null?null:v.coupons.map(c=>{
    if(!c||!id(c.id)||ids.has(c.id)||!label(c.title,160)||!['available','claimed','used','expired'].includes(c.state)||(c.expiresAt!==null&&!instant(c.expiresAt)))return no()
    ids.add(c.id);return Object.freeze({id:c.id,title:c.title,state:c.state,expiresAt:c.expiresAt})
  })
  if(v.invitation!==null&&(!v.invitation||!id(v.invitation.displayCode)||!nat(v.invitation.acceptedCount)))return no()
  if(v.devices!==null&&(!v.devices||!nat(v.devices.active)||(v.devices.limit!==null&&!nat(v.devices.limit))))return no()
  return Object.freeze({accountId:owner,serverTime:v.serverTime,points:v.points,checkIn:v.checkIn,coupons:coupons&&Object.freeze(coupons),
    invitation:v.invitation&&Object.freeze({displayCode:v.invitation.displayCode,acceptedCount:v.invitation.acceptedCount}),
    devices:v.devices&&Object.freeze({active:v.devices.active,limit:v.devices.limit})})
}
/** 每个已登录用户一个实例，切换账号先 close()。后台未开通的栏目为 null，不冒充限额无限或积分为零。 */
export function createMemberBenefits(accountId:string,service:BenefitsService){
  const a=createConfirmedActions<BenefitAction>(accountId,service,['check-in','claim-coupon','accept-invitation','revoke-session'])
  let closed=false
  async function getStatus(s?:AbortSignal){
    if(closed||s?.aborted)throw Error('账号已关闭或读取已取消。')
    const v=await service.status(s)
    if(closed||s?.aborted)throw Error('账号已关闭或读取已取消。')
    return publicView(v,accountId)
  }
  return {getStatus,getPending:a.getPending,getReceipt:a.getReceipt,close(){closed=true;a.close()},
    checkIn:(ask:Consent<BenefitAction>,s?:AbortSignal)=>a.act({action:'check-in',target:null},ask,s),
    claimCoupon:(id:string,ask:Consent<BenefitAction>,s?:AbortSignal)=>a.act({action:'claim-coupon',target:id},ask,s),
    acceptInvitation:(code:string,ask:Consent<BenefitAction>,s?:AbortSignal)=>a.act({action:'accept-invitation',target:code},ask,s),
    revokeDeviceSession:(publicId:string,ask:Consent<BenefitAction>,s?:AbortSignal)=>a.act({action:'revoke-session',target:publicId},ask,s),
  }
}
