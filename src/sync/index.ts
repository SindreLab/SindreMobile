import {capabilityFailure,type Result,type Reason} from '../platform/capability.ts'

export type SyncChange<T>={id:string;value:T}
export interface SyncBatch<T>{cursor:string|null;changes:readonly SyncChange<T>[]}
export interface SyncReply<T>{cursor:string;acknowledged:readonly string[];changes:readonly SyncChange<T>[];conflicts:readonly {id:string;reason:string}[]}
export interface SyncPort<T>{
  local:{
    pending(limit:number,signal:AbortSignal):Promise<SyncBatch<T>>
    /** 在应用同一个数据库事务内比较 cursor、保存新数据、新 cursor 和确认的本地操作。不能部分提交。 */
    commit(expected:SyncBatch<T>,reply:SyncReply<T>):Promise<boolean>
  }
  /** 显式授权服务负责以变更 id 幂等，并提供真实游标/确认/冲突；不自行猜业务合并策略。 */
  remote:{exchange(batch:SyncBatch<T>,signal:AbortSignal):Promise<SyncReply<T>>}
  allowsSync:()=>boolean
}
export interface SyncOptions{limit?:number;signal?:AbortSignal;timeoutMs?:number}
class SyncFailure extends Error{readonly reason:Reason;constructor(reason:Reason){super(reason);this.reason=reason}}
const validID=(id:unknown):id is string=>typeof id==='string'&&id.length>0&&id.length<=256&&!/[\x00-\x1f]/.test(id)
const changes=(x:unknown,max=1000):x is SyncChange<unknown>[]=>Array.isArray(x)&&x.length<=max&&x.every(c=>c&&validID(c.id)&&Object.prototype.hasOwnProperty.call(c,'value'))&&new Set(x.map(c=>c.id)).size===x.length
function json<T>(value:T):T{const encoded=JSON.stringify(value);if(encoded===undefined||encoded.length>4*1024*1024)throw new SyncFailure('unavailable');return JSON.parse(encoded) as T}
function replyOK<T>(r:SyncReply<T>,batch:SyncBatch<T>){
 if(!r||!validID(r.cursor)||!changes(r.changes)||!Array.isArray(r.acknowledged)||!Array.isArray(r.conflicts)||r.conflicts.length>1000)return false
 const sent=new Set(batch.changes.map(c=>c.id)),seen=new Set<string>()
 for(const id of r.acknowledged){if(!sent.has(id)||seen.has(id))return false;seen.add(id)}
 for(const c of r.conflicts){if(!c||!sent.has(c.id)||seen.has(c.id)||typeof c.reason!=='string'||!c.reason||c.reason.length>1024)return false;seen.add(c.id)}
 return true
}
export interface SyncReport{cursor:string;acknowledged:number;received:number;conflicts:readonly {id:string;reason:string}[]}
export function createSync<T=unknown>(port?:SyncPort<T>){
 let bound=port,busy=false,stopRun:(()=>void)|undefined
 return{
  configure(p?:SyncPort<T>){if(busy)throw Error('同步运行中，请先停止。');bound=p},
  async start(options:SyncOptions={}):Promise<Result<SyncReport>>{
   const fail=(reason:Reason,msg:string)=>capabilityFailure<SyncReport>('sync.start','BUSINESS',reason,msg),p=bound
   if(!p)return fail('unsupported','请先绑定应用数据库和已授权的同步服务。')
   try{if(p.allowsSync()!==true)return fail('permission_denied','尚未授权同步。')}catch{return fail('execution_failed','无法核对同步授权。')}
   if(busy)return fail('unavailable','同一同步任务仍在运行。')
   const limit=options.limit??100,timeout=options.timeoutMs??60000
   if(!Number.isSafeInteger(limit)||limit<1||limit>1000||!Number.isSafeInteger(timeout)||timeout<1||timeout>300000)return fail('unavailable','请检查批次大小或超时。')
   if(options.signal?.aborted)return fail('cancelled','同步已取消。')
   busy=true;const own=new AbortController();let timed=false,settle!:(reason:Error)=>void
   // 读取或网络请求即使宿主未及时响应取消，也不会因此继续提交本地事务。
   const stopped=new Promise<never>((_,reject)=>settle=reject)
   const abort=()=>{own.abort();settle(new SyncFailure(timed?'unavailable':'cancelled'))}
   stopRun=abort
   const timer=setTimeout(()=>{timed=true;abort()},timeout)
   const check=()=>{if(own.signal.aborted)throw new SyncFailure(timed?'unavailable':'cancelled')}
   options.signal?.addEventListener('abort',abort,{once:true})
   try{
     const batch=json(await Promise.race([p.local.pending(limit,own.signal),stopped]));check()
     if(!batch||!(batch.cursor===null||validID(batch.cursor))||!changes(batch.changes,limit))throw new SyncFailure('unavailable')
     if(p.allowsSync()!==true)throw new SyncFailure('permission_denied')
     const reply=json(await Promise.race([p.remote.exchange(json(batch),own.signal),stopped]));check()
     if(!replyOK(reply,batch))throw new SyncFailure('execution_failed')
     if(p.allowsSync()!==true)throw new SyncFailure('permission_denied')
     // 提交开始后不能假装已回滚；允许事务完成并读取真实提交结果。
     clearTimeout(timer);options.signal?.removeEventListener('abort',abort);stopRun=undefined
     if(!await p.local.commit(batch,reply))throw new SyncFailure('unavailable')
     return{ok:true,value:{cursor:reply.cursor,acknowledged:reply.acknowledged.length,received:reply.changes.length,conflicts:reply.conflicts}}
   }catch(error){const reason=error instanceof SyncFailure?error.reason:'execution_failed'
     return fail(reason,reason==='cancelled'?'同步已取消；确认游标未推进。':reason==='permission_denied'?'同步授权已撤销。':
       reason==='unavailable'?'数据、游标、超时或本地事务版本冲突；请核对后再次同步。':'同步失败；保留未确认的本地操作。')
   }finally{clearTimeout(timer);options.signal?.removeEventListener('abort',abort);busy=false;stopRun=undefined}
  },
  stop(){stopRun?.()},
 }
}
export const sync=createSync()
