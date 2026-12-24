import {openChannel,type Channel,type Payload,type ReceiveOptions} from './streams.ts'
import {capabilityFailure,type Result} from '../platform/capability.ts'

/** 兼容浏览器原生 RTCDataChannel、调用方选装的 RN WebRTC；
 * 不重复附近设备的握手、确认、配对，也不替业务建立信令/STUN/TURN。
 */
export interface RTCChannelPort {
 readonly readyState:string
 readonly bufferedAmount:number
 binaryType:'arraybuffer'|'blob'
 addEventListener(type:'open'|'close'|'error',callback:()=>void):void
 addEventListener(type:'message',callback:(event:{data:unknown})=>void):void
 removeEventListener(type:'open'|'close'|'error',callback:()=>void):void
 removeEventListener(type:'message',callback:(event:{data:unknown})=>void):void
 send(data:string|ArrayBuffer):void
 close():void
}
type PeerPort={createDataChannel(label:string,options?:{ordered?:boolean}):RTCChannelPort}
export const webrtc={
 /** 调用方拥有并已明确选好 peer；只创建指定 data channel，不触碰摄像头和媒体流。 */
 connect(peer:PeerPort,label:string,options:ReceiveOptions<Payload>&{ordered?:boolean}={}):Promise<Result<Channel<Payload>>>{
   if(options.signal?.aborted)return Promise.resolve(capabilityFailure('webrtc.connect','NETWORK','cancelled','已取消。'))
   if(options.timeout!==undefined&&(!Number.isInteger(options.timeout)||options.timeout<1||options.timeout>120000))return Promise.resolve(capabilityFailure('webrtc.connect','NETWORK','unavailable','超时参数无效。'))
   try{if(!peer||typeof label!=='string'||!label.length||label.length>256||!peer.createDataChannel)return Promise.resolve(capabilityFailure('webrtc.connect','NETWORK','unsupported','尚未取得应用明确配置的 WebRTC peer。'))
     return webrtc.attach(peer.createDataChannel(label,{ordered:options.ordered??true}),options)
   }catch{return Promise.resolve(capabilityFailure('webrtc.connect','NETWORK','execution_failed','无法建立已选 peer 的数据通道。'))}
 },
 /** 接管一条业务明确选中的 channel；关闭只释放这条 channel，不关闭宿主整个 peer。 */
 attach(channel:RTCChannelPort,options:ReceiveOptions<Payload>={}):Promise<Result<Channel<Payload>>>{
   if(!channel)return Promise.resolve(capabilityFailure('webrtc.attach','NETWORK','unsupported','尚未取得 WebRTC 数据通道。'))
   if(options.signal?.aborted){try{channel.close()}catch{}return Promise.resolve(capabilityFailure('webrtc.attach','NETWORK','cancelled','已取消。'))}
   return openChannel('webrtc.attach',events=>{
     channel.binaryType='arraybuffer'
     const open=()=>events.open(),close=()=>events.close(),error=()=>events.error()
     const message=(event:{data:unknown})=>{const d=event.data;if(typeof d==='string'||d instanceof ArrayBuffer)events.message(d);else events.error()}
     channel.addEventListener('open',open);channel.addEventListener('close',close)
     channel.addEventListener('error',error);channel.addEventListener('message',message)
     if(channel.readyState==='open')open();else if(channel.readyState==='closed'||channel.readyState==='closing')error()
     return{send:data=>{if(channel.readyState!=='open'||channel.bufferedAmount>8*1024*1024)throw Error('channel busy');channel.send(data)},
       close:()=>{channel.removeEventListener('open',open);channel.removeEventListener('close',close);channel.removeEventListener('error',error);channel.removeEventListener('message',message);channel.close()}}
   },options)
 },
}
