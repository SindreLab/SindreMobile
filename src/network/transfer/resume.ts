import {capabilityFailure,type Result,type Reason} from '../../platform/capability.ts'
import type {MobileFile} from '../../storage/file/reference.ts'
import {downloadName,type TransferOptions} from './task.ts'

export interface PartialWriter {append(chunk:Uint8Array):Promise<void>;close():Promise<void>}
export interface DownloadStore {
  size():Promise<number>
  open(offset:number):Promise<PartialWriter>
  finish(name:string):Promise<MobileFile>
  discard():Promise<void>
}
export type ResumeState='idle'|'downloading'|'paused'|'completed'|'discarded'
export interface ResumeSnapshot {state:ResumeState;received:number;total?:number}
export interface ResumeDownload {
  getStatus():ResumeSnapshot
  resume(options?:TransferOptions):Promise<Result<{done:boolean;received:number;total:number;file?:MobileFile}>>
  pause():void
  discard():Promise<Result<void>>
}
type Host={fetcher?:typeof fetch;createStore?:()=>Promise<DownloadStore>;platform:string}
class Interrupted extends Error{readonly reason:Reason;constructor(reason:Reason){super(reason);this.reason=reason}}
const safeLength=(s:string|null)=>s&&/^\d+$/.test(s)&&Number.isSafeInteger(Number(s))?Number(s):undefined
const tag=(s:string|null)=>typeof s==='string'&&/^"[^"\r\n]*"$/.test(s)?s:undefined
const validURL=(s:string)=>typeof s==='string'&&/^https:\/\/[^/?#\s@\\]+(?:[/?][^\s#\\]*)?$/i.test(s)&&!/[\x00-\x1f\x7f]/.test(s)
/** 保存本任务的真实局部内容与强 ETag。不会把重新下载冒充续传；文件最终确认后才移交。 */
export function createResumeDownload(url:string,host:Host,config:{maxBytes?:number}={}):ResumeDownload{
 const max=config.maxBytes??268435456
 type Output={done:boolean;received:number;total:number;file?:MobileFile}
 let state:ResumeState='idle',received=0,total:number|undefined,etag:string|undefined,store:DownloadStore|undefined,complete:MobileFile|undefined
 let controller:AbortController|undefined,running:Promise<Result<Output>>|undefined
 const failure=<T>(reason:Reason,message:string)=>capabilityFailure<T>('download.resume',host.platform,reason,message)
 const result=async(options:TransferOptions):Promise<Result<Output>>=>{
   if(!host.fetcher||!host.createStore)return failure('unsupported','当前未接入可流式写入的本地下载宿主。')
   if(!validURL(url)||!Number.isSafeInteger(max)||max<1||max>Number.MAX_SAFE_INTEGER)return failure('unavailable','请检查 HTTPS 地址或大小限制。')
   if(state==='discarded')return failure('unavailable','此下载任务已丢弃。')
   if(complete&&total!==undefined)return{ok:true,value:{done:true,received,total,file:complete}}
   const timeout=options.timeout??60000
   if(!Number.isSafeInteger(timeout)||timeout<1||timeout>2147483647)return failure('unavailable','请检查下载超时。')
   if(options.signal?.aborted)return failure('cancelled','下载已暂停。')
   const own=new AbortController();controller=own;let timedOut=false,writing=false
   const stop=()=>own.abort(),timer=setTimeout(()=>{timedOut=true;stop()},timeout)
   const check=()=>{if(own.signal.aborted)throw new Interrupted(timedOut?'unavailable':'cancelled')}
   options.signal?.addEventListener('abort',stop,{once:true})
   let reader:ReadableStreamDefaultReader<Uint8Array>|undefined,writer:PartialWriter|undefined
   let corrupted=false
   const cancelReader=()=>{void reader?.cancel().catch(()=>{})}
   own.signal.addEventListener('abort',cancelReader,{once:true})
   state='downloading'
   try{
     check()
     if(received>0&&(!store||await store.size()!==received)){corrupted=true;throw new Interrupted('execution_failed')}
     if(store&&total!==undefined&&received===total){if(await store.size()!==received){corrupted=true;throw new Interrupted('execution_failed')};complete=await store.finish(downloadName(url));state='completed';return{ok:true,value:{done:true,received,total,file:complete}}}
     const headers:Record<string,string>={}
     if(received>0){if(!etag||total===undefined)throw new Interrupted('execution_failed');headers.Range='bytes='+received+'-';headers['If-Range']=etag}
     const start=received,response=await host.fetcher(url,{method:'GET',headers,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:own.signal})
     check()
     try{
       if(response.redirected||response.headers.get('content-encoding')&&response.headers.get('content-encoding')?.toLowerCase()!=='identity')throw new Interrupted('unavailable')
       const version=tag(response.headers.get('etag')),length=safeLength(response.headers.get('content-length'))
       let end:number
       if(start===0){
         if(response.status!==200||version===undefined||length===undefined||length>max)throw new Interrupted('unavailable')
         etag=version;total=length;end=length
       }else{
         // 200/416 或版本变更不可拼接；保留旧局部内容直至用户主动丢弃。
         if(response.status!==206||version!==etag)throw new Interrupted('unavailable')
         const match=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range')??'')
         const from=match&&Number(match[1]),last=match&&Number(match[2]),full=match&&Number(match[3])
         if(!match||!Number.isSafeInteger(from)||!Number.isSafeInteger(last)||!Number.isSafeInteger(full)||from!==start||full!==total||last!<from!||last!>=full!||length!==undefined&&length!==last!-from!+1)throw new Interrupted('unavailable')
         end=last!+1
       }
       if(total===undefined||end>total)throw new Interrupted('execution_failed')
       store??=await host.createStore()
       if(await store.size()!==start){corrupted=true;throw new Interrupted('execution_failed')}
       reader=response.body?.getReader()
       if(!reader&&end!==start)throw new Interrupted('execution_failed')
       if(reader){
         writer=await store.open(start)
         for(;;){const part=await reader.read();check();if(part.done)break;if(!part.value.length)continue
           if(received+part.value.length>end){corrupted=true;throw new Interrupted('execution_failed')}
           writing=true;await writer.append(part.value);received+=part.value.length;writing=false
           try{options.onProgress?.({loaded:received,total,percent:total?100*received/total:100})}catch{throw new Interrupted('execution_failed')}
           check()
         }
         try{await writer.close();writer=undefined}catch{corrupted=true;throw new Interrupted('execution_failed')}
       }
       if(await store.size()!==received){corrupted=true;throw new Interrupted('execution_failed')}
       check()
       if(received!==end)throw new Interrupted('execution_failed')
       if(received===total){complete=await store.finish(downloadName(url));state='completed';return{ok:true,value:{done:true,received,total,file:complete}}}
       state='paused';return{ok:true,value:{done:false,received,total}}
     }finally{if(!reader){try{await response.body?.cancel()}catch{}}}
   }catch(error){
     if(writing)corrupted=true
     if(writer)try{await writer.close()}catch{corrupted=true}
     if(store&&!corrupted)try{if(await store.size()!==received)corrupted=true}catch{corrupted=true}
     if(corrupted){try{await store?.discard()}catch{}store=undefined;received=0;total=undefined;etag=undefined;state='discarded'}
     else state=received>0?'paused':'idle'
     const reason=own.signal.aborted?(timedOut?'unavailable':'cancelled'):error instanceof Interrupted?error.reason:'execution_failed'
     return failure(reason,corrupted?'本地局部文件状态不一致，已停止该任务，请重新开始。':reason==='cancelled'?'已暂停，保留已确认字节。':
       reason==='unavailable'?'超时、服务器未提供可验证的 Range/强 ETag、文件版本改变或超出限制；已有局部数据未拼接。':'下载未完成，已保留可核对的数据。')
   }finally{
     clearTimeout(timer);options.signal?.removeEventListener('abort',stop);own.signal.removeEventListener('abort',cancelReader)
     if(reader){try{await reader.cancel()}catch{}try{reader.releaseLock()}catch{}}
     controller=undefined
   }
 }
 return{
   getStatus:()=>({state,received,total}),
   resume(options={}){if(running)return Promise.resolve(failure('unavailable','已有同一个下载任务在运行。'))
     running=result(options).finally(()=>{running=undefined});return running},
   pause:()=>controller?.abort(),
   async discard(){
     if(state==='completed')return failure('unavailable','完整文件已经移交，不能通过局部下载任务删除。')
     controller?.abort();if(running)await running
     if(complete)return failure('unavailable','完整文件已经移交。')
     try{await store?.discard();store=undefined;received=0;total=undefined;etag=undefined;state='discarded';return{ok:true,value:undefined}}
     catch{return failure('execution_failed','无法丢弃应用缓存中的局部数据。')}
   },
 }
}
/** H5 会话 Blob；原生用可追加文件，不强行把大型文件全部读取到 JS 内存。 */
export function createBlobDownloadStore():DownloadStore{
 let size=0,parts:BlobPart[]=[]
 return{size:async()=>size,
  async open(offset){if(offset!==size)throw Error('offset');let closed=false
    return{async append(chunk){if(closed)throw Error('writer closed');const copy=Uint8Array.from(chunk);parts.push(copy);size+=copy.length},async close(){closed=true}}},
  async finish(name){const blob=new Blob(parts);parts=[];return{name,blob,size:blob.size}},
  async discard(){parts=[];size=0},
 }
}
