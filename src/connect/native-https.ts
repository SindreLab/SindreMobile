import {createLocalReceiver, type LocalReceiveEndpoint, type LocalReceiveItem, type LocalReceiveReview, type LocalStoredResult} from './receiver.ts'
import {capabilityFailure, type Result, type Reason} from '../platform/capability.ts'

import { sendPickedFile, type NativeDocumentSender, type LocalDocumentOptions } from './native-send.ts'
import type { MobileFile } from '../storage/file/reference.ts'

type Identity={certificate:string;fingerprint:string}
type Raw={kind:string;id:string;method?:string;path?:string;peer?:string;json?:string;size?:number;digest?:string;uri?:string}
export type NativeHttpsBridge={
  sender?:NativeDocumentSender
  available():boolean;foreground():boolean;permission():Promise<boolean>;onBackground:(stop:()=>void)=>()=>void
  getIdentity():Promise<Identity>;getLocalAddress?:()=>Promise<string|null>;events:(cb:(e:Raw)=>void)=>()=>void;randomBytes:(n:number)=>Uint8Array
  start:(address:string,port:number,peer:string,fingerprint:string,windowMs:number)=>Promise<{port:number;fingerprint:string}>
  allowBody:(id:string,bytes:number)=>void;reply:(id:string,status:number,json:string)=>void;stop:()=>Promise<void>
}
export type LocalReceiptOptions={
  /** 本机实际 LAN 接口的字面 IP。不填时只选当前单一的 Wi-Fi/有线私网地址，然后显示给用户确认。 */
  address?:string;port?:number;windowMs?:number;signal:AbortSignal
  label:string;peer:Identity&{label:string}
  confirmListen:(r:{address:string;peer:string;fingerprint:string})=>boolean|Promise<boolean>
  confirm:(offer:LocalReceiveReview,signal:AbortSignal)=>boolean|readonly string[]|Promise<boolean|readonly string[]>
  onStored:(file:{item:LocalReceiveItem;uri:string;integrity:'sha256'|'tls_and_size'})=>void|Promise<void>
  maxFileBytes?:number;maxTotalBytes?:number
}
export type LocalReceipt={address:string;port:number;fingerprint:string;stop:()=>Promise<void>}
let host:NativeHttpsBridge|undefined
let owner:symbol|undefined
const fp=(x:unknown)=>typeof x==='string'?x.replace(/:/g,'').toLowerCase():''
const identity=(x:Identity|undefined)=>!!x&&/^[a-f0-9]{64}$/.test(fp(x.fingerprint))&&typeof x.certificate==='string'&&
  x.certificate.length<=16384&&/^-----BEGIN CERTIFICATE-----\s[\s\S]+-----END CERTIFICATE-----\s*$/.test(x.certificate)
const fail=<T>(r:Reason):Result<T>=>capabilityFailure('nearby.receive','peer',r,{
  unsupported:'当前端没有原生 HTTPS 收件宿主，可用已配对的附近聊天。',cancelled:'本次接收已取消。',
  permission_denied:'未允许在本地网络被指定联系人访问。',unavailable:'请回到前台，检查所选接口、证书以及系统网络权限。',execution_failed:'请提供核对过的对端证书、接收确认及文件交付方式。',
}[r])
/** 由 Expo 模板在启动时登记，无访问网卡、读取存储或请求权限等副作用。 */
export function configureNativeHttps(h:NativeHttpsBridge){host=h}
/** 用户打开“我的设备凭证”时读取公钥指纹；每台设备独立生成私钥，私钥永不出系统密钥库。 */
export async function getLocalDeviceIdentity():Promise<Result<Identity>>{
  try{if(!host?.available())return fail('unsupported');if(!host.foreground())return fail('unavailable')
    const out=await host.getIdentity();return identity(out)?{ok:true,value:Object.freeze({certificate:out.certificate,fingerprint:fp(out.fingerprint)})}:fail('execution_failed')
  }catch{return fail('unavailable')}
}
// 人机确认可能晚回或不回。离开页面或超时后，迟来的同意不能再打开网络服务。
function decision(work:()=>boolean|Promise<boolean>,signal:AbortSignal):Promise<'yes'|'no'|'stop'|'expired'>{
  return new Promise(resolve=>{
    let done=false
    const finish=(v:'yes'|'no'|'stop'|'expired')=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);resolve(v)}
    const abort=()=>finish('stop'),timer=setTimeout(()=>finish('expired'),60000)
    signal.addEventListener('abort',abort,{once:true})
    if(signal.aborted)abort();else void Promise.resolve().then(work).then(v=>finish(v===true?'yes':'no'),()=>finish('no'))
  })
}
/** 显式打开前台收件窗口。没有受支持的原生宿主时不会新建其他网络连接。 */
export async function receiveFiles(options:LocalReceiptOptions):Promise<Result<LocalReceipt>>{
  const runtime=host;if(!runtime?.available())return fail('unsupported')
  const h:NativeHttpsBridge=runtime
  if(!options||!options.signal||!identity(options.peer)||typeof options.confirmListen!=='function'||typeof options.confirm!=='function'||typeof options.onStored!=='function')return fail('execution_failed')
  if(options.signal.aborted)return fail('cancelled')
  if(!h.foreground()||owner)return fail('unavailable')
  const ticket=Symbol('receive');function release(){if(owner===ticket)owner=undefined}
  let address=options.address??'';const port=options.port??0,ms=options.windowMs??300000
  if(!Number.isInteger(port)||port<0||port>65535||!Number.isInteger(ms)||ms<1000||ms>1800000)return fail('execution_failed')
  let starting:Promise<{port:number;fingerprint:string}>|undefined
  let endpoint:LocalReceiveEndpoint|undefined,timer:ReturnType<typeof setTimeout>|undefined,started=false,closed=false
  let off=()=>{},background=()=>{},closing:Promise<void>|undefined
  const requests=new Map<string,AbortController>()
  type Stored={item:LocalReceiveItem;accept:(r:LocalStoredResult)=>void;reject:()=>void;progress:(n:number)=>void}
  const files=new Map<string,Stored>()
  const reply=(id:string,status:number,data?:unknown)=>{try{h.reply(id,status,data===undefined?'':JSON.stringify(data))}catch{/* 宿主可能已退后台。 */}}
  async function stop(){
    if(closing)return closing
    closed=true;clearTimeout(timer);options.signal.removeEventListener('abort',onAbort);background();off();endpoint?.close()
    for(const c of requests.values())c.abort();requests.clear();for(const f of files.values())f.reject();files.clear()
    closing=(async()=>{try{if(starting)await starting.catch(()=>{});if(started||starting)await h.stop()}finally{release()}})();return closing
  }
  const onAbort=()=>{void stop().catch(()=>{})}
  async function event(e:Raw){
    if(!e||typeof e.id!=='string'||e.id.length>80)return
    if(e.kind==='stopped'){onAbort();return}
    if(e.kind==='ended'){requests.get(e.id)?.abort();requests.delete(e.id);files.get(e.id)?.reject();files.delete(e.id);return}
    if(e.kind==='progress'){if(typeof e.size==='number')files.get(e.id)?.progress(e.size);return}
    if(e.kind==='stored'){
      const f=files.get(e.id)
      if(!f)return
      if(typeof e.size!=='number'||typeof e.digest!=='string'||typeof e.uri!=='string'||!/^file:\/[^\0\r\n]+$/.test(e.uri)){f.reject();return}
      const uri=e.uri,received=e.size,sha=e.digest
      f.accept({size:received,sha256:sha,commit:()=>options.onStored({item:f.item,uri,integrity:f.item.sha256?'sha256':'tls_and_size'}),discard:()=>{}})
      return
    }
    if(e.kind!=='request')return
    if(!endpoint||closed){reply(e.id,503);return}
    if((e.method!=='GET'&&e.method!=='POST')||!e.path||typeof e.peer!=='string'||requests.has(e.id)){reply(e.id,400);return}
    const ctl=new AbortController();requests.set(e.id,ctl)
    const req={method:e.method as 'GET'|'POST',path:e.path,peerCertificate:e.peer,signal:ctl.signal}
    try{
      const out=e.path.split('?')[0]==='/api/localsend/v2/upload'?await endpoint.uploadToStorage(req,(item,signal,progress)=>
        new Promise<LocalStoredResult>((resolve,reject)=>{
          const abort=()=>{files.delete(e.id);reject(Error('Stopped'));reply(e.id,409)}
          files.set(e.id,{item,progress,reject:abort,accept:x=>{signal.removeEventListener('abort',abort);files.delete(e.id);resolve(x)}})
          if(signal.aborted){abort();return}signal.addEventListener('abort',abort,{once:true})
          try{h.allowBody(e.id,item.size)}catch{abort()}
        })):await endpoint.handle({...req,body:e.json?JSON.parse(e.json):undefined})
      reply(e.id,out.status,out.json)
    }catch{reply(e.id,400)}finally{requests.delete(e.id)}
  }
  owner=ticket
  try{
    if(!address){address=await h.getLocalAddress?.()??'';if(!address||options.signal.aborted){release();return fail(options.signal.aborted?'cancelled':'unavailable')}}
    const consent=await decision(()=>options.confirmListen({address,peer:options.peer.label,fingerprint:fp(options.peer.fingerprint)}),options.signal)
    if(consent!=='yes'){release();return fail(consent==='expired'?'unavailable':'cancelled')}
    if(options.signal.aborted){release();return fail('cancelled')}
    if(address!=='127.0.0.1'&&address!=='::1'){
      const permission=await decision(()=>h.permission(),options.signal)
      if(permission!=='yes'){release();return fail(permission==='stop'?'cancelled':permission==='expired'?'unavailable':'permission_denied')}
    }
    if(options.signal.aborted||!h.foreground()){release();return fail('unavailable')}
    off=h.events(e=>{void event(e).catch(()=>reply(e.id,500))});background=h.onBackground(onAbort)
    starting=h.start(address,port,options.peer.certificate,fp(options.peer.fingerprint),ms)
    const actual=await starting;started=true
    if(closed||options.signal.aborted||!h.foreground()){await stop();return fail('cancelled')}
    const configured=createLocalReceiver({self:{label:options.label,port:actual.port,fingerprint:actual.fingerprint},
      from:{label:options.peer.label,fingerprint:options.peer.fingerprint},confirm:options.confirm,onFile(){throw Error('only platform storage')},
      randomBytes:n=>h.randomBytes(n),platformStorage:{maxFileBytes:options.maxFileBytes,maxTotalBytes:options.maxTotalBytes}})
    if(!configured.ok){await stop();return fail(configured.reason)}
    endpoint=configured.value;options.signal.addEventListener('abort',onAbort,{once:true})
    if(options.signal.aborted){await stop();return fail('cancelled')}
    timer=setTimeout(onAbort,ms)
    return {ok:true,value:Object.freeze({address,port:actual.port,fingerprint:fp(actual.fingerprint),stop})}
  }catch{await stop().catch(()=>{});return fail('unavailable')}
}

/** 例：await nearby.sendDocument(picked.value, options)；使用用户选择的文件引用，逐块直传。 */
export const sendDocument=(file:MobileFile,options:LocalDocumentOptions)=>sendPickedFile(host,file,options)
