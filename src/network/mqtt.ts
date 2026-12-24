import {capabilityFailure,type Result} from '../platform/capability.ts'
import {openChannel,type ReceiveOptions,type Payload} from './streams.ts'
type Message={topic:string;payload:Uint8Array}
type QoS=0|1|2
interface MqttClient {
  on(name:'connect'|'close'|'error',cb:()=>void):unknown
  on(name:'message',cb:(topic:string,data:Uint8Array)=>void):unknown
  publishAsync(topic:string,payload:string,options:{qos:QoS;retain:boolean}):Promise<unknown>
  subscribeAsync(topic:string,options:{qos:QoS}):Promise<{qos:number}[]>
  unsubscribeAsync(topic:string):Promise<unknown>
  end(force:boolean):unknown
}
export type MqttConnect=(url:string,options:{reconnectPeriod:0;queueQoSZero:false;resubscribe:false;clean:true;connectTimeout:number;username?:string;password?:string;clientId?:string})=>MqttClient
let factory:MqttConnect|undefined
export function setMQTTConnect(connect?:MqttConnect){factory=connect}
/** 选用 MQTT.js；不自动注册客户端、缓存发送、重连或扫描 broker。 */
export const mqtt={async connect(address:string,opt:ReceiveOptions<Message>&{username?:string;password?:string;clientId?:string}={}){
 const failure=(op:string,reason:'unsupported'|'unavailable'|'execution_failed'|'cancelled',message:string)=>capabilityFailure<never>('mqtt.'+op,'NETWORK',reason,message)
 if(!factory)return failure('connect','unsupported','请在应用入口选配 MQTT.js。')
 if(!/^wss:\/\//i.test(address)||/[\s@\\\x00-\x1f]/.test(address))return failure('connect','unavailable','需要显式 WSS broker 地址。')
 const connect=factory;let client:MqttClient|undefined,active=false
 const channel=await openChannel<Message>('mqtt.connect',events=>{
  client=connect(address,{username:opt.username,password:opt.password,clientId:opt.clientId,reconnectPeriod:0,queueQoSZero:false,resubscribe:false,clean:true,connectTimeout:opt.timeout??10000})
  client.on('connect',()=>{active=true;events.open()});client.on('error',events.error);client.on('close',events.close)
  client.on('message',(topic,payload)=>events.message({topic,payload:Uint8Array.from(payload)}))
  return {send(_data:Payload){throw Error('Use publish')},close(){active=false;client?.end(true)}}
 },opt)
 if(!channel.ok)return channel
 const c=client!,session=channel.value
 async function action(name:string,fn:()=>Promise<unknown>):Promise<Result<void>>{
   if(!active)return failure(name,'unavailable','连接未打开。')
   let timer:ReturnType<typeof setTimeout>|undefined
   try{return await Promise.race([fn().then(()=>({ok:true as const,value:undefined})),
     session.finished.then(()=>failure(name,'cancelled','连接已关闭。')),new Promise<Result<void>>(r=>{timer=setTimeout(()=>r(failure(name,'unavailable','等待 broker 应答超时。')),opt.timeout??10000)})])}
   catch{return failure(name,'execution_failed','MQTT 请求失败。')}finally{if(timer)clearTimeout(timer)}
 }
 const valid=(topic:string,qos:QoS)=>typeof topic==='string'&&topic.length>0&&topic.length<=32768&&!topic.includes('\0')&&[0,1,2].includes(qos)
 return{ok:true as const,value:{
    publish:(topic:string,message:string,qos:QoS=1)=>!valid(topic,qos)||/[#+]/.test(topic)||typeof message!=='string'||message.length>4*1024*1024?Promise.resolve(failure('publish','unavailable','无效主题、消息或 QoS。')):action('publish',()=>c.publishAsync(topic,message,{qos,retain:false})),
    subscribeTopic:(topic:string,qos:QoS=1)=>valid(topic,qos)?action('subscribe',async()=>{const result=await c.subscribeAsync(topic,{qos});if(!result.length||result.some(x=>x.qos>2))throw Error('refused subscription')}):Promise.resolve(failure('subscribe','unavailable','无效订阅主题。')),
    unsubscribe:(topic:string)=>valid(topic,0)?action('unsubscribe',()=>c.unsubscribeAsync(topic)):Promise.resolve(failure('unsubscribe','unavailable','无效主题。')),
    subscribe:session.subscribe,close:session.close,finished:session.finished
 }}
}}
