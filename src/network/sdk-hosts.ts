import type {StreamHost,Payload} from './streams.ts'

/** 可选 EventSource 官方协议实现（原生可用支持 fetch 的 eventsource 包），不重复解析 SSE。 */
export interface EventStream {
  addEventListener(type:'open',listener:()=>void):void
  addEventListener(type:'error',listener:()=>void):void
  addEventListener(type:'message',listener:(message:MessageEvent)=>void):void
  close():void
}
export function createSSEHost(EventSourceClass:new(url:string)=>EventStream):NonNullable<StreamHost['sse']>{
  return(address,e)=>{
    const s=new EventSourceClass(address)
    s.addEventListener('open',e.open);s.addEventListener('error',e.error)
    s.addEventListener('message',x=>{if(typeof x.data==='string')e.message({event:x.type,data:x.data,id:x.lastEventId});else e.error()})
    return {send(){throw Error('read only')},close:()=>s.close()}
  }
}
type RawBytes=string|Uint8Array|ArrayBuffer
function bytes(data:RawBytes):Payload{
  if(typeof data==='string'||data instanceof ArrayBuffer)return data
  return Uint8Array.from(data).buffer
}
/** SDK 结构沿用 Node net/dgram 的回调；只绑定应用明确安装的原生库。 */
export interface NativeTCP {
  createConnection(input:{host:string;port:number},connected:()=>void):{
    on(name:'data',cb:(data:RawBytes)=>void):unknown
    on(name:'error'|'close',cb:()=>void):unknown
    write(data:string|Uint8Array,encoding:undefined,callback:(error?:Error)=>void):unknown
    destroy():void
  }
}
export interface NativeUDP {
  createSocket(options:{type:'udp4'}):{
    on(name:'message',cb:(data:RawBytes,from:{address:string;port:number})=>void):unknown
    on(name:'error'|'close'|'listening',cb:()=>void):unknown
    bind(port:number):unknown
    send(data:string|Uint8Array,offset:number|undefined,length:number|undefined,port:number,host:string,callback:(error?:unknown)=>void):unknown
    close():void
  }
}
const payload=(d:Payload):string|Uint8Array=>typeof d==='string'?d:new Uint8Array(d)
export function createNativeSocketHost(sdk:{tcp?:NativeTCP;udp?:NativeUDP}):StreamHost {
  const openTCP=sdk.tcp
  const openUDP=sdk.udp
  return{
    tcp:openTCP?((target,e)=>{
      const net=openTCP.createConnection(target,e.open)
      net.on('data',d=>e.message(bytes(d)));net.on('error',e.error);net.on('close',e.close)
      return{send:data=>new Promise<void>((resolve,reject)=>net.write(payload(data),undefined,err=>err?reject(err):resolve())),close:()=>net.destroy()}
    }):undefined,
    udp:openUDP?((target,localPort,e)=>{
      const socket=openUDP.createSocket({type:'udp4'})
      socket.on('message',(d,r)=>{const b=bytes(d);if(b instanceof ArrayBuffer)e.message({data:b,from:{host:r.address,port:r.port}})})
      socket.on('error',e.error);socket.on('close',e.close);socket.on('listening',e.open);socket.bind(localPort??0)
      return{send:d=>new Promise<void>((resolve,reject)=>socket.send(payload(d),undefined,undefined,target.port,target.host,err=>err?reject(err):resolve())),close:()=>socket.close()}
    }):undefined,
  }
}
