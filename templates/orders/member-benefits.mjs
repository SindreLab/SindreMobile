/** 可选的回环商店沙箱：积分不可兑换现金，不建支付订单。进程退出即丢弃；生产需自己的账户服务和持久幂等记录。 */
import {randomUUID} from 'node:crypto'
const fail=(status)=>{throw Object.assign(Error('demo member action not available'),{status})}
const actions=new Set(['check-in','claim-coupon','accept-invitation','revoke-session'])
const titles={'check-in':'今日签到','claim-coupon':'领取体验券','accept-invitation':'登记邀请码','revoke-session':'退出所选设备'}
const explanations={'check-in':'UTC 每日一次，领取 1 个无现金价值的联调积分。','claim-coupon':'领取一张仅用于联调展示的体验券，不抵扣款项。','accept-invitation':'仅登记一次邀请关系；邀请方得到 1 个无现金价值的联调积分。','revoke-session':'撤销此账户所选的其他会话；再次使用该设备时需要重新登录。'}
const id=(v)=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,128}$/.test(v)
export function createRewardsSandbox({owners,sessions,grants,now}){
  // 邀请码只用于示例活动，不是登录令牌或真实账户 ID。凭访问码登录后才能读取活动。
  const states=new Map(), inv=new Map(), requests=new Map(), coupon='demo-paper', limit=3
  for(const owner of owners){
    const state={id:owner.id,day:'',points:0,claimed:false,referrer:null,code:randomUUID(),acceptedCount:0}
    states.set(owner.id,state);inv.set(state.code,owner.id)
  }
  const day=()=>new Date(now()).toISOString().slice(0,10),iso=n=>new Date(n).toISOString()
  const active=(owner)=>[...sessions.entries()].filter(([,v])=>v.owner.id===owner.id&&v.until>now())
  function status(owner){
    const s=states.get(owner.id);if(!s)return fail(404)
    return {accountId:owner.id,serverTime:iso(now()),points:s.points,checkIn:s.day===day()?'checked-in':'available',
      coupons:[{id:coupon,title:'联调体验券（无现金价值）',state:s.claimed?'claimed':'available',expiresAt:null}],
      invitation:{displayCode:s.code,acceptedCount:s.acceptedCount},devices:{active:active(owner).length,limit}}
  }
  function check(owner,op,current){
    const s=states.get(owner.id);if(!s||!actions.has(op?.action))return false
    if(op.action==='check-in')return op.target===null&&s.day!==day()
    if(!id(op.target))return false
    if(op.action==='claim-coupon')return op.target===coupon&&!s.claimed
    if(op.action==='accept-invitation')return !s.referrer&&inv.has(op.target)&&inv.get(op.target)!==owner.id
    return active(owner).some(([key,v])=>key!==current&&v.publicId===op.target)
  }
  function make(owner,op,current){
    const at=now()
    // 限流仅作用于该账户，保留回执一小时; 原动作被业务规则二次约束，不依赖客户端缓存。
    for(const [k,r] of requests)if(at-r.created>=3600000)requests.delete(k)
    if([...requests.values()].filter(v=>v.owner===owner.id).length>=64)return fail(429)
    if(!check(owner,op,current))return fail(409)
    const ticket=randomUUID(),t={action:op.action,target:op.target,ticket,accountId:owner.id,title:titles[op.action],explanation:explanations[op.action],
      serverTime:iso(at),expiresAt:iso(at+60000)}
    requests.set(ticket,{owner:owner.id,created:at,intent:t,state:'pending'})
    return t
  }
  function request(owner,ticket){
    const r=requests.get(ticket)
    if(!r||r.owner!==owner.id||now()-r.created>=3600000)return fail(404)
    return r
  }
  function apply(owner,ticket,current){
    const r=request(owner,ticket),op=r.intent
    if(r.state!=='pending')return // 同一 ticket 不重复加积分或撤销会话。
    if(now()>=Date.parse(op.expiresAt)||!check(owner,op,current)){r.state='rejected';return}
    const s=states.get(owner.id)
    if(op.action==='check-in'){s.day=day();s.points++}
    else if(op.action==='claim-coupon'){s.claimed=true}
    else if(op.action==='accept-invitation'){s.referrer=inv.get(op.target);const inviter=states.get(s.referrer);inviter.points++;inviter.acceptedCount++}
    else {
      for(const [key,v] of active(owner))if(key!==current&&v.publicId===op.target){
        sessions.delete(key);for(const [k,x] of grants)if(x.session===key)grants.delete(k)
      }
    }
    r.state='applied'
  }
  function receipt(owner,ticket){const r=request(owner,ticket);return {ticket,accountId:owner.id,action:r.intent.action,target:r.intent.target,state:r.state}}
  return {allowLogin:owner=>active(owner).length<limit,status,make,apply,receipt}
}
