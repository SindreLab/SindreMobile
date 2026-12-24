import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'
import type { NearbyChat, ChatSendOptions } from './messaging.ts'

/** 群成员由当前设备已经逐一配对的会话确定，不从网络包里的名字猜身份。 */
type RoomPort = {
  bind: (key:string,receive:(text:string)=>Promise<void>)=>(()=>void)|undefined
  send: (key:string,text:string,options:ChatSendOptions)=>Promise<Result<void>>
}
const verified=new WeakMap<NearbyChat,RoomPort>()
/** 只接受本 SDK 已双向确认的通道；卡片、别名和地址都不能替代此检查。 */
export const isVerifiedChat=(peer:NearbyChat)=>verified.has(peer)
export const detachRoomPort=(peer:NearbyChat)=>{verified.delete(peer)}
/** 内部连接到普通消息层；公开入口不接收任意地址、驱动标记或自称可信的会话。 */
export function attachRoomPort(peer:NearbyChat,port:RoomPort){verified.set(peer,port)}

export type RoomMember=Readonly<{ name:string; peer:NearbyChat }>
export type RoomRoster=Readonly<{id:string;name:string;self:string;members:readonly string[]}>
export type RoomText=Readonly<{from:string;text:string}>
export type RoomDelivery=Readonly<{
  state:'delivered'|'partial'|'undelivered'
  delivered:readonly string[]
  failed:readonly Readonly<{member:string;reason:Reason}>[]
}>
export type ChatRoom=Readonly<{
  roster:RoomRoster
  sendText:(text:string,options?:ChatSendOptions)=>Promise<Result<RoomDelivery>>
  close:()=>void
}>
export type CreateRoomOptions={
  /** 同一组成员共享本次房间标识；它不是口令，不能替代两人之间的校验码。 */
  id:string;name:string;self:string;members:readonly RoomMember[]
  confirm:(roster:RoomRoster,signal:AbortSignal)=>boolean|Promise<boolean>
  onText:(message:RoomText)=>void|Promise<void>
  signal?:AbortSignal;timeoutMs?:number
}
const safeLabel=(s:unknown):s is string=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=40&&
 !/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(s)
const result=<T>(value:T):Result<T>=>({ok:true,value})
const reasonText={permission_denied:'需要本机用户确认完整成员名单。',cancelled:'已退出或取消此次群聊。',
  execution_failed:'房间、成员名单或消息无效。',unavailable:'成员会话已关闭、忙碌或本机已加入该房间。',unsupported:'请先和每个成员建立本库已确认的单聊。'}
function failure<T>(reason:Reason){return capabilityFailure<T>('nearby.room','peer',reason,reasonText[reason])}

/** 3–8 人无中心离线群聊：在每台设备上选择同一份名单，所有成员只通过已核对的直连接收，不代转。 */
export async function createChatRoom(options:CreateRoomOptions):Promise<Result<ChatRoom>>{
  if(!options||!Array.isArray(options.members)||options.members.length<2||options.members.length>7||
    typeof options.id!=='string'||!/^[A-Za-z0-9._-]{1,64}$/.test(options.id)||!safeLabel(options.name)||!safeLabel(options.self)||
    typeof options.onText!=='function')return failure('execution_failed')
  if(typeof options.confirm!=='function')return failure('permission_denied')
  if(options.signal?.aborted)return failure('cancelled')
  if(typeof AbortController!=='function')return failure('unsupported')
  const ms=options.timeoutMs??120000
  if(!Number.isInteger(ms)||ms<1||ms>300000)return failure('execution_failed')
  const self=options.self, people=[...options.members].map(m=>({name:m?.name,peer:m?.peer})),receive=options.onText
  const names=[self,...people.map(p=>p.name)]
  if(names.some(n=>!safeLabel(n))||new Set(names).size!==names.length||new Set(people.map(p=>p.peer)).size!==people.length)
    return failure('execution_failed')
  const contacts=people.map(p=>({name:p.name,port:verified.get(p.peer)}))
  if(contacts.some(p=>!p.port))return failure('unsupported')
  const roster:RoomRoster=Object.freeze({id:options.id,name:options.name,self,members:Object.freeze([...names].sort())})
  const key=JSON.stringify([roster.id,roster.name,roster.members]),ctl=new AbortController()
  let stopped:Reason|undefined,unblock!:()=>void
  const exit=new Promise<boolean>(resolve=>{unblock=()=>resolve(false)})
  const stop=(reason:Reason)=>{if(!stopped){stopped=reason;ctl.abort();unblock()}}
  const abort=()=>stop('cancelled'),timer=setTimeout(()=>stop('unavailable'),ms)
  options.signal?.addEventListener('abort',abort,{once:true})
  if(options.signal?.aborted)abort()
  try{
    const agreed=await Promise.race([exit,Promise.resolve().then(()=>stopped?false:options.confirm(roster,ctl.signal))])
    if(stopped)return failure(stopped)
    if(agreed!==true)return failure('permission_denied')
  }catch{return failure(stopped??'execution_failed')}
  finally{clearTimeout(timer);options.signal?.removeEventListener('abort',abort)}
  let closed=false,sending=false
  const release:(()=>void)[]=[]
  const close=()=>{if(closed)return;closed=true;for(const off of release.splice(0))off()}
  for(const c of contacts){
    const off=c.port!.bind(key,async(text)=>{if(closed)throw Error('closed');await receive(Object.freeze({from:c.name,text}))})
    if(!off){close();return failure('unavailable')}
    release.push(off)
  }
  return result(Object.freeze({roster,close,
    async sendText(text:string,sendOptions:ChatSendOptions={}):Promise<Result<RoomDelivery>>{
      if(closed||sendOptions.signal?.aborted)return failure('cancelled')
      if(sending)return failure('unavailable')
      if(typeof text!=='string'||!text.trim()||text.length>4096)return failure('execution_failed')
      sending=true
      try{
        const rows=await Promise.all(contacts.map(async c=>{
          try{const status=await c.port!.send(key,text,sendOptions);return {name:c.name,reason:status.ok?undefined:status.reason}}
          catch{return {name:c.name,reason:'execution_failed' as Reason}}
        }))
        const delivered=Object.freeze(rows.filter(r=>!r.reason).map(r=>r.name))
        const failed=Object.freeze(rows.flatMap(r=>r.reason?[Object.freeze({member:r.name,reason:r.reason})]:[]))
        return result(Object.freeze({state:!failed.length?'delivered':delivered.length?'partial':'undelivered',delivered,failed}))
      }finally{sending=false}
    }}))
}
