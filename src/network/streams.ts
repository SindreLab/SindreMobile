import {capabilityFailure,type Result,type Reason} from '../platform/capability.ts'

export type Payload=string|ArrayBuffer
export type Endpoint={host:string;port:number}
export interface ReceiveOptions<T> {signal?:AbortSignal;timeout?:number;onMessage?:(data:T)=>void}
export interface Channel<T> {send(data:Payload):Promise<Result<void>>;subscribe(fn:(data:T)=>void):()=>void;close():void;finished:Promise<Result<void>>}
export interface Events<T>{open():void;message(data:T):void;error():void;close():void}
export interface Driver { send(data:Payload):void|Promise<void>;close():void }
type Open<T>=(events:Events<T>)=>Driver|Promise<Driver>
const fail=<T>(cap:string,why:Reason,msg:string):Result<T>=>capabilityFailure(cap,'NETWORK',why,msg)
const invalid=(cap:string)=>fail<never>(cap,'unavailable','请检查 endpoint、端口、输入或超时设置。')
const unavailable=(cap:string)=>fail<never>(cap,'unsupported','当前宿主没有启用该通信适配器。')
const endpoint=(x:Endpoint)=>!!x&&typeof x.host==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,252}$/.test(x.host)&&Number.isInteger(x.port)&&x.port>0&&x.port<=65535
const url=(x:string,scheme:RegExp)=>typeof x==='string'&&scheme.test(x)&&!/[\s\x00-\x1f\\@]/.test(x)
/** 一次会话；只有对端握手/SDK open 才成功。默认无重连、无后台广播、无消息日志。 */
export async function openChannel<T>(cap:string,open:Open<T>|undefined,opt:ReceiveOptions<T>={}):Promise<Result<Channel<T>>>{
 if(!open)return unavailable(cap)
 const timeout=opt.timeout??10000
 if(!Number.isInteger(timeout)||timeout<1||timeout>120000)return invalid(cap)
 if(opt.signal?.aborted)return fail(cap,'cancelled','已取消。')
 let driver:Driver|undefined,closed=false,ready=false
 const listeners=new Set<(d:T)=>void>();if(opt.onMessage)listeners.add(opt.onMessage)
 let accept!:(r:Result<Channel<T>>)=>void,complete!:(r:Result<void>)=>void
 const result=new Promise<Result<Channel<T>>>(r=>accept=r),finished=new Promise<Result<void>>(r=>complete=r)
 let timer:ReturnType<typeof setTimeout>
 const terminate=(why?:Reason)=>{
   if(closed)return;closed=true;clearTimeout(timer);opt.signal?.removeEventListener('abort',abort)
   const state=why?fail<void>(cap,why,why==='cancelled'?'会话已停止。':why==='unavailable'?'握手超时。':'通信失败或连接已断开。'):{ok:true as const,value:undefined}
   if(!ready)accept(state.ok?fail(cap,'execution_failed','连接未建立。'):state)
   listeners.clear();try{driver?.close()}catch{}complete(state)
 }
 const abort=()=>terminate('cancelled')
 const active:Channel<T>={
   async send(data){if(closed||!ready||!driver)return fail(cap,'unavailable','连接未打开。')
      if(typeof data!=='string'&&!(data instanceof ArrayBuffer))return invalid(cap)
      if(typeof data==='string'?data.length>16*1024*1024:data.byteLength>16*1024*1024)return invalid(cap)
      let sendTimer:ReturnType<typeof setTimeout>|undefined
      try{return await Promise.race([Promise.resolve(driver.send(data)).then(()=>closed?fail<void>(cap,'cancelled','已取消。'):{ok:true as const,value:undefined}),
        finished.then(()=>fail<void>(cap,'cancelled','连接已关闭。')),new Promise<Result<void>>(r=>{sendTimer=setTimeout(()=>r(fail(cap,'unavailable','发送超时。')),timeout)})])}
      catch{return fail(cap,'execution_failed','发送失败。')}finally{if(sendTimer)clearTimeout(sendTimer)}
   },
   subscribe(fn){if(!closed)listeners.add(fn);return()=>listeners.delete(fn)},
   close(){terminate()},finished,
 }
 let opened=false
 const announce=()=>{if(opened&&driver&&!closed&&!ready){ready=true;clearTimeout(timer);accept({ok:true,value:active})}}
 const events:Events<T>={open(){opened=true;announce()},message(d){if(closed||!ready)return;for(const fn of [...listeners]){try{fn(d)}catch{/* 用户处理错误不导致重连 */}}},error(){terminate('execution_failed')},close(){terminate(ready?undefined:'execution_failed')}}
 timer=setTimeout(()=>terminate('unavailable'),timeout);opt.signal?.addEventListener('abort',abort,{once:true})
 // 延迟启动中的连接也必须在取消后关闭。同步 open 需等 driver 保存再返回。
 try{void Promise.resolve(open(events)).then(d=>{driver=d;if(closed){try{d.close()}catch{}}else announce()},()=>terminate('execution_failed'))}catch{terminate('execution_failed')}
 return result
}
type WXTask={onOpen(fn:()=>void):void;onError(fn:()=>void):void;onClose(fn:()=>void):void;onMessage(fn:(x:{data:Payload})=>void):void;
 send(x:{data:Payload;success:()=>void;fail:(err:unknown)=>void}):void;close(x:{code:number}):void}
type WXTCPSocket={connect(x:{address:string;port:number}):void;write(data:Payload):void;onConnect(fn:()=>void):void;onMessage(fn:(r:{message:ArrayBuffer})=>void):void;onError(fn:()=>void):void;onClose(fn:()=>void):void;close():void}
type WXUDP={bind(port?:number):number;send(x:{address:string;port:number;message:Payload}):void;close():void;onMessage(fn:(r:{message:ArrayBuffer;remoteInfo:{address:string;port:number}})=>void):void;onListening(fn:()=>void):void;onError(fn:()=>void):void;onClose(fn:()=>void):void}
type WX={connectSocket?(x:{url:string;protocols?:string[]}):WXTask;createTCPSocket?():WXTCPSocket;createUDPSocket?():WXUDP}
declare const wx:WX|undefined
const mini=()=>typeof wx!=='undefined'?wx:undefined
export interface Datagram {data:ArrayBuffer;from:Endpoint}
export interface ServerEvent {event:string;data:string;id:string}
export interface StreamHost{
  websocket?:(url:string,protocols:string[]|undefined,e:Events<Payload>)=>Driver|Promise<Driver>
  sse?:(url:string,e:Events<ServerEvent>)=>Driver|Promise<Driver>
  tcp?:(target:Endpoint,e:Events<Payload>)=>Driver|Promise<Driver>
  udp?:(target:Endpoint,localPort:number|undefined,e:Events<Datagram>)=>Driver|Promise<Driver>
}
function webSocket(url:string,protocols:string[]|undefined,e:Events<Payload>):Driver{
 const socket=new WebSocket(url,protocols);socket.binaryType='arraybuffer'
 socket.onopen=e.open;socket.onclose=r=>{if(r.code===1000||r.code===1001)e.close();else e.error()};socket.onerror=e.error
 socket.onmessage=r=>{if(typeof r.data==='string'||r.data instanceof ArrayBuffer)e.message(r.data);else e.error()}
 return {send(data){if(socket.readyState!==WebSocket.OPEN||socket.bufferedAmount>8*1024*1024)throw Error('socket busy');socket.send(data)},close:()=>socket.close()}
}
function wxSocket(api:WX,url:string,protocols:string[]|undefined,e:Events<Payload>):Driver{
 const t=api.connectSocket!({url,protocols});t.onOpen(e.open);t.onClose(e.close);t.onError(e.error)
 t.onMessage(r=>e.message(r.data))
 return {send:data=>new Promise<void>((success,fail)=>t.send({data,success,fail})),close:()=>t.close({code:1000})}
}
export function createStreams(){
 let host:StreamHost={}
 const configure=(value:StreamHost={})=>{host={...value}}
 const websocket={connect(address:string,opt:ReceiveOptions<Payload>&{protocols?:string[]}={}){
   if(!url(address,/^wss:\/\//i))return Promise.resolve(invalid('websocket.connect'))
   const w=mini();const open=host.websocket??(w?.connectSocket?((a,p,e)=>wxSocket(w,a,p,e)):typeof WebSocket!=='undefined'?webSocket:undefined)
   return openChannel('websocket.connect',open?e=>open(address,opt.protocols,e):undefined,opt)
 }}
 const sse={connect(address:string,opt:ReceiveOptions<ServerEvent>&{events?:readonly string[]}={}){
   if(!url(address,/^https:\/\//i))return Promise.resolve(invalid('sse.connect'))
   const open=host.sse??(!mini()&&typeof EventSource!=='undefined'?((a,e)=>{
     const s=new EventSource(a,{withCredentials:false})
     s.onopen=e.open;s.onerror=e.error
     const receive=(r:MessageEvent)=>e.message({event:r.type,data:r.data,id:r.lastEventId})
     s.onmessage=receive
     for(const name of new Set(opt.events??[]))if(name!=='message'&&name!=='error'&&name!=='open')s.addEventListener(name,receive as EventListener)
     return{send(){throw Error('read only')},close:()=>s.close()}
   }):undefined)
   return openChannel('sse.connect',open?e=>open(address,e):undefined,opt)
 }}
 const tcp={connect(target:Endpoint,opt:ReceiveOptions<Payload>={}){
   if(!endpoint(target))return Promise.resolve(invalid('tcp.connect'))
   const w=mini(),open=host.tcp??(w?.createTCPSocket?((a,e)=>{
     const t=w.createTCPSocket!();t.onConnect(e.open);t.onError(e.error);t.onClose(e.close);t.onMessage(x=>e.message(x.message));t.connect({address:a.host,port:a.port})
     return{send:b=>t.write(b),close:()=>t.close()}
   }):undefined)
   return openChannel('tcp.connect',open?e=>open(target,e):undefined,opt)
 }}
 const udp={connect(target:Endpoint,opt:ReceiveOptions<Datagram>&{localPort?:number}={}){
   if(!endpoint(target)||opt.localPort!==undefined&&(!Number.isInteger(opt.localPort)||opt.localPort<0||opt.localPort>65535))return Promise.resolve(invalid('udp.connect'))
   const w=mini(),open=host.udp??(w?.createUDPSocket?((a,p,e)=>{
     const t=w.createUDPSocket!();t.onListening(e.open);t.onError(e.error);t.onClose(e.close);t.onMessage(x=>e.message({data:x.message,from:{host:x.remoteInfo.address,port:x.remoteInfo.port}}));t.bind(p)
     return{send:b=>t.send({address:a.host,port:a.port,message:b}),close:()=>t.close()}
   }):undefined)
   return openChannel('udp.connect',open?e=>open(target,opt.localPort,e):undefined,opt)
 },
 async send(target:Endpoint,data:Payload,opt:{signal?:AbortSignal;timeout?:number}={}){
   const channel=await udp.connect(target,opt);if(!channel.ok)return channel
   try{return await channel.value.send(data)}finally{channel.value.close()}
 }}
 return {configure,websocket,sse,tcp,udp}
}
export const {configure:setStreamHost,websocket,sse,tcp,udp}=createStreams()
