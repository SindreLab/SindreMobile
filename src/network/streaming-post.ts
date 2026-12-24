import {capabilityFailure,type Result,type Reason} from '../platform/capability.ts'
import {validOperationKey} from './response.ts'
import type {ServerEvent} from './streams.ts'

export type EventParserFactory=(config:{
 maxBufferSize:number;onEvent(event:{event?:string;data:string;id?:string}):void;
 onId(id:string):void;onError(error:{type:string}):void
})=>{feed(chunk:string):void;reset(options?:{consume?:boolean}):void}
export interface StreamingPOSTOptions {
  headers?:Record<string,string>
  idempotencyKey?:string
  signal?:AbortSignal
  timeout?:number
  onEvent?:(event:ServerEvent)=>void|Promise<void>
}
export class SSEPostError extends Error{readonly reason:Reason;constructor(reason:Reason){super('流式请求未完成。');this.reason=reason}}
let parserFactory:EventParserFactory|undefined
/** 可选 eventsource-parser：不自行重写 SSE 协议，不给默认应用增加解析依赖。 */
export function setEventSourceParser(factory?:EventParserFactory){parserFactory=factory}
function headers(options:StreamingPOSTOptions,native:boolean){
 const out:Record<string,string>=Object.create(null)
 for(const [k,value] of Object.entries(options.headers??{})){
   const key=k.toLowerCase()
   if(!/^[!#$%&'*+.^_\x60|~0-9a-z-]+$/.test(key)||typeof value!=='string'||/[\r\n\x00]/.test(value)||
      ['cookie','set-cookie','host','content-length','content-type','accept','idempotency-key','referer','x-http-method','x-http-method-override','x-method-override'].includes(key)||key in out)throw new SSEPostError('unavailable')
   out[key]=value
 }
 if(native&&options.idempotencyKey===undefined)throw new SSEPostError('unsupported')
 if(options.idempotencyKey!==undefined){if(!validOperationKey(options.idempotencyKey))throw new SSEPostError('unavailable');out['idempotency-key']=options.idempotencyKey}
 out['accept']='text/event-stream';out['content-type']='application/json'
 return out
}
/** 真正逐块读取、逐事件返回。只执行一次明确 POST；不会把整段 JSON 响应当 SSE、不自动重试。
 * 原生默认复用 P1 经锁定的 Expo fetch 且要求服务幂等键；H5 使用应用自身的标准 fetch。
 */
export function createSSEPOST(host:{platform:string;fetcher:()=>typeof fetch|undefined;native?:boolean}){
 async function* iteratePost(url:string,body:unknown,options:StreamingPOSTOptions={}):AsyncGenerator<ServerEvent,void,void>{
   const fetcher=host.fetcher(),create=parserFactory,timeout=options.timeout??60000
   if(!fetcher||!create||typeof TextDecoder==='undefined'||typeof AbortController==='undefined')throw new SSEPostError('unsupported')
   if(typeof url!=='string'||!/^https:\/\/[^/?#@\\\s]+(?:[/?][^#\\\s]*)?$/i.test(url)||/[\x00-\x1f\x7f]/.test(url)||!Number.isSafeInteger(timeout)||timeout<1||timeout>300000)throw new SSEPostError('unavailable')
   if(options.signal?.aborted)throw new SSEPostError('cancelled')
   const requestHeaders=headers(options,!!host.native)
   let json:string|undefined
   try{json=JSON.stringify(body)}catch{throw new SSEPostError('unavailable')}
   if(json===undefined||json.length>1048576)throw new SSEPostError('unavailable')
   const own=new AbortController();let timed=false,reader:ReadableStreamDefaultReader<Uint8Array>|undefined
   const abort=()=>{own.abort();void reader?.cancel().catch(()=>{})}
   const timer=setTimeout(()=>{timed=true;abort()},timeout)
   const check=()=>{if(own.signal.aborted)throw new SSEPostError(timed?'unavailable':'cancelled')}
   options.signal?.addEventListener('abort',abort,{once:true})
   let lastId='',count=0
   const queue:ServerEvent[]=[]
   let parser:ReturnType<EventParserFactory>|undefined
   try{
   parser=create({maxBufferSize:1048576,onId:id=>{lastId=id},onEvent(message){
     if(message.data.length>1048576||queue.length>=4096||++count>1000000)throw new SSEPostError('unavailable')
     if(message.id!==undefined)lastId=message.id
     queue.push({event:message.event??'message',data:message.data,id:lastId})
   },onError:error=>{if(error.type==='max-buffer-size-exceeded')throw new SSEPostError('unavailable')}})
     const response=await fetcher(url,{method:'POST',headers:requestHeaders,body:json,credentials:'omit',redirect:'error',signal:own.signal,referrerPolicy:'no-referrer'})
     check()
     if(response.redirected||response.status!==200||!/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get('content-type')??'')||!response.body){
       try{await response.body?.cancel()}catch{}throw new SSEPostError('execution_failed')
     }
     reader=response.body.getReader();const decoder=new TextDecoder('utf-8',{fatal:true})
     for(;;){
       const part=await reader.read();check()
       if(part.done){const last=decoder.decode();if(last)parser.feed(last);while(queue.length){check();yield queue.shift()!}break}
       // feed bounded chunks to avoid a large incoming read creating an unbounded event queue
       for(let offset=0;offset<part.value.length;offset+=16384){parser.feed(decoder.decode(part.value.subarray(offset,offset+16384),{stream:true}))
         while(queue.length){check();yield queue.shift()!}}
     }
     check()
   }catch(e){if(own.signal.aborted)check();if(e instanceof SSEPostError)throw e;throw new SSEPostError('execution_failed')}
   finally{clearTimeout(timer);options.signal?.removeEventListener('abort',abort);abort();try{reader?.releaseLock()}catch{}try{parser?.reset()}catch{}}
 }
 return {iteratePost,
   async post(url:string,body:unknown,options:StreamingPOSTOptions={}):Promise<Result<{events:number;lastEventId:string}>>{
     let events=0,lastEventId=''
     try{for await(const event of iteratePost(url,body,options)){events++;lastEventId=event.id;await options.onEvent?.(event)}
       return{ok:true,value:{events,lastEventId}}
     }catch(e){const reason=e instanceof SSEPostError?e.reason:'execution_failed'
       return capabilityFailure('sse.post',host.platform,reason,reason==='unsupported'?'未接入支持流式 POST 的客户端、解析器或原生幂等契约。':
         reason==='cancelled'?'流式请求已取消。':reason==='unavailable'?'请检查输入、超时或流大小。':'流式请求失败；已经收到的事件不自动重放。')}
   },
 }
}
