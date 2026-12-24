import {capabilityFailure,type Result,type Reason} from '../platform/capability.ts'

export type ChatMessage={role:'system'|'user'|'assistant';content:string}
export type ChatRequest={messages:readonly ChatMessage[];model?:string}
export type ChatReply={text:string;model?:string}
export type InferenceRequest={model:string;input:unknown}
export interface RemoteAIService{
  chat?(request:ChatRequest,signal:AbortSignal):Promise<ChatReply>
  stream?(request:ChatRequest,signal:AbortSignal):AsyncIterable<string>
  infer?(request:InferenceRequest,signal:AbortSignal):Promise<unknown>
}
export interface AIRequestOptions {signal?:AbortSignal;timeoutMs?:number}
type Bind={service?:RemoteAIService;allowsRemote?:()=>boolean}
type ExtraError='cancelled'|'permission_denied'|'unsupported'|'unavailable'|'execution_failed'
export class TaskFailure extends Error{readonly reason:ExtraError;constructor(reason:ExtraError){super(reason);this.reason=reason}}
export function resultTask<T>(name:string,platform:()=>string,options:AIRequestOptions,
  operation:(signal:AbortSignal)=>Promise<T>):Promise<Result<T>>{
 const origin=platform()
 const failure=(why:Reason)=>capabilityFailure<T>(name,origin,why,
   why==='cancelled'?'请求已取消。':why==='permission_denied'?'尚未授权此服务。':why==='unsupported'?'当前未配置可用的此项能力。':why==='unavailable'?'输入不符合支持范围或任务超时。':'任务执行失败。')
 const timeout=options.timeoutMs??60000
 if(!Number.isInteger(timeout)||timeout<1||timeout>300000)return Promise.resolve(failure('unavailable'))
 if(options.signal?.aborted)return Promise.resolve(failure('cancelled'))
 return new Promise(resolve=>{
   const control=new AbortController();let done=false
   function finish(r:Result<T>){if(done)return;done=true;clearTimeout(timer);options.signal?.removeEventListener('abort',abort);resolve(r)}
   function stop(why:Reason){finish(failure(why));control.abort()}
   const abort=()=>stop('cancelled'),timer=setTimeout(()=>stop('unavailable'),timeout)
   options.signal?.addEventListener('abort',abort,{once:true})
   void Promise.resolve().then(()=>{if(control.signal.aborted)throw new TaskFailure('cancelled');return operation(control.signal)})
    .then(value=>finish({ok:true,value}),error=>finish(failure(error instanceof TaskFailure?error.reason:'execution_failed')))
 })
}
const validChat=(r:ChatRequest)=>r&&Array.isArray(r.messages)&&r.messages.length>0&&r.messages.length<=200&&
  r.messages.every(m=>m&&['system','user','assistant'].includes(m.role)&&typeof m.content==='string')&&
  r.messages.reduce((n,m)=>n+m.content.length,0)<=262144&&
  (r.model===undefined||typeof r.model==='string'&&r.model.length<=128)
const validReply=(r:ChatReply)=>r&&typeof r.text==='string'&&r.text.length<=1048576&&
  (r.model===undefined||typeof r.model==='string')
function check(s:AbortSignal){if(s.aborted)throw new TaskFailure('cancelled')}

/** 绑定方负责服务的真实认证与网络适配；本库不保存供应商密钥、不默认访问任何 AI。 */
export function createGateway(resolve:()=>Bind|undefined,platform:()=>string){
 function service(){const configured=resolve();if(!configured?.service)throw new TaskFailure('unsupported')
   if(configured.allowsRemote?.()!==true)throw new TaskFailure('permission_denied');return configured.service}
 function snapshot(request:ChatRequest){if(!validChat(request))throw new TaskFailure('unavailable');return {model:request.model,messages:request.messages.map(m=>({role:m.role,content:m.content}))}}
 return {
   chat:(r:ChatRequest,options:AIRequestOptions={})=>resultTask('ai.chat',platform,options,async signal=>{
     const s=service();if(!s.chat)throw new TaskFailure('unsupported');const reply=await s.chat(snapshot(r),signal)
     check(signal);if(!validReply(reply))throw new TaskFailure('execution_failed');return reply
   }),
   stream:(r:ChatRequest,options:AIRequestOptions&{onDelta?:(text:string)=>void}={})=>resultTask('ai.stream',platform,options,async signal=>{
     const s=service();if(!s.stream)throw new TaskFailure('unsupported')
     let text='';const it=s.stream(snapshot(r),signal)[Symbol.asyncIterator]()
     const cancel=()=>{try{void Promise.resolve(it.return?.()).catch(()=>{})}catch{}}
     signal.addEventListener('abort',cancel,{once:true})
     try{for(;;){check(signal);const next=await it.next();check(signal);if(next.done)break
       if(typeof next.value!=='string'||text.length+next.value.length>1048576)throw new TaskFailure('execution_failed')
       text+=next.value;options.onDelta?.(next.value)}
       return{text}
     }finally{signal.removeEventListener('abort',cancel);if(!signal.aborted)await it.return?.()}
   }),
   infer:(r:InferenceRequest,options:AIRequestOptions={})=>resultTask('ai.infer',platform,options,async signal=>{
     const s=service();if(!s.infer)throw new TaskFailure('unsupported')
     if(!r||typeof r.model!=='string'||!r.model.trim()||r.model.length>128)throw new TaskFailure('unavailable')
     // Only explicit, JSON-compatible input; never attach device media / stored credentials.
     const raw=JSON.stringify(r.input);if(raw===undefined||raw.length>262144)throw new TaskFailure('unavailable')
     const answer=await s.infer({model:r.model,input:JSON.parse(raw)},signal);check(signal)
     const output=JSON.stringify(answer);if(output===undefined||output.length>1048576)throw new TaskFailure('execution_failed');return JSON.parse(output) as unknown
   }),
 }
}

/** 复用 SindreMobile P1 createClient；不另造 HTTP/认证/重试协议。服务器须实现明确路由及返回类型。 */
export function createHTTPAI(client:{post<T=unknown>(route:string,json:unknown,options:{signal:AbortSignal;idempotencyKey?:string}):Promise<T|undefined>},config:{
 chatRoute?:string;inferRoute?:string;stream?:RemoteAIService['stream'];
 /** 仅在实际服务支持去重时提供每次操作的业务幂等键。 */
 idempotencyKey?:(operation:'chat'|'infer')=>string|undefined
}):RemoteAIService{
 const chatRoute=config.chatRoute,inferRoute=config.inferRoute
 const options=(signal:AbortSignal,op:'chat'|'infer')=>({signal,idempotencyKey:config.idempotencyKey?.(op)})
 return{
  chat:chatRoute?async(data,signal)=>{const r=await client.post<ChatReply>(chatRoute,data,options(signal,'chat'));if(!r)throw new TaskFailure('execution_failed');return r}:undefined,
  infer:inferRoute?(data,signal)=>client.post(inferRoute,data,options(signal,'infer')):undefined,
  stream:config.stream,
 }
}
