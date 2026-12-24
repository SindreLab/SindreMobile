import type { MobileFile } from '../storage/file/reference.ts'
import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'
import { boundedLabel, validFile } from './transfer.ts'

export type LocalDeviceContact = Readonly<{ label:string; certificate:string; fingerprint:string }>
export type LocalDocumentOptions = {
  label:string; to:LocalDeviceContact & {address:string;port:number}; signal:AbortSignal
  confirm:(r:Readonly<{to:string;address:string;port:number;fingerprint:string;name:string;size:number}>)=>boolean|Promise<boolean>
  /** 已知摘要可直接提交；默认不为计算摘要而在对端同意前读取文件。 */
  sha256?:string; timeoutMs?:number; onProgress?:(sent:number,total:number)=>void
}
export type LocalDocumentDelivery = Readonly<{state:'received'|'no_transfer_needed'|'declined';bytes:number}>
type WireReply={status:number;json?:string;bytes?:number}
export type NativeDocumentSender = {
  open:(id:string,address:string,port:number,pem:string,fp:string,timeoutMs:number)=>Promise<void>
  prepare:(id:string,offer:string)=>Promise<WireReply>
  upload:(id:string,session:string,token:string,fileUri:string,size:number)=>Promise<WireReply>
  close:(id:string)=>Promise<void>
  progress:(cb:(id:string,completed:number)=>void)=>()=>void
}
type Dependencies = {
  available():boolean;foreground():boolean;permission():Promise<boolean>;randomBytes(n:number):Uint8Array
  onBackground(cb:()=>void):()=>void;getIdentity():Promise<{certificate:string;fingerprint:string}>;sender?:NativeDocumentSender
}
const result=<T>(reason:Reason):Result<T>=>capabilityFailure('nearby.sendDocument','peer',reason,{
  cancelled:'已取消本次发送。',unsupported:'当前宿主没有手机文件直传能力。',permission_denied:'未允许访问本地网络。',
  unavailable:'所选设备、网络、文件或系统权限暂不可用。',execution_failed:'文件尚未获对方完整确认，不会自动重发。'}[reason])
const fingerprint=(val:unknown)=>typeof val==='string'?val.toLowerCase().replace(/:/g,''):''
const token=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_.~-]{1,128}$/.test(v)
const privateAddress=(v:unknown)=>{
  if(typeof v!=='string'||v.length>64)return false
  if(v==='::1'||v==='127.0.0.1')return true
  if(v.includes(':'))return /^f[cd][0-9a-f]{2}:[0-9a-f:]+$/i.test(v)
  const octets=v.split('.');if(octets.length!==4||octets.some(n=>!/^(?:0|[1-9][0-9]{0,2})$/.test(n)||+n>255))return false
  const [a,b]=octets.map(Number);return a===10||a===192&&b===168||a===172&&b>=16&&b<=31
}
const uriOK=(uri:string)=>typeof uri==='string'&&uri.length<=4096&&
  (/^content:\/\/[^/?#\s]+\/[^#\r\n]+$/.test(uri)||/^file:\/\/\/[^?#\r\n]+$/.test(uri))
let active=false

/** 例：const picked=await file.pick(); if(picked.ok) await nearby.sendDocument(picked.value,{...})。只对用户指定的一个文件操作。 */
export async function sendPickedFile(host:Dependencies|undefined,file:MobileFile,o:LocalDocumentOptions):Promise<Result<LocalDocumentDelivery>> {
  if(!host?.available()||!host.sender)return result('unsupported')
  if(active||!host.foreground())return result('unavailable')
  const f=file&&'path'in file?file.path:undefined,size=file?.size??0,fp=fingerprint(o?.to?.fingerprint)
  if(!o?.signal||typeof o.confirm!=='function'||!boundedLabel(o.label,64)||!boundedLabel(o.to?.label,64)||
     !privateAddress(o.to.address)||!Number.isInteger(o.to.port)||o.to.port<1||o.to.port>65535||
     !/^[a-f0-9]{64}$/.test(fp)||typeof o.to.certificate!=='string'||o.to.certificate.length>16384||
     !/^-----BEGIN CERTIFICATE-----\s[\s\S]+-----END CERTIFICATE-----\s*$/.test(o.to.certificate)||
     !f||!uriOK(f)||!validFile(file.name)||!Number.isSafeInteger(size)||size<1||size>1073741824)return result('execution_failed')
  const sha=o.sha256?.toLowerCase(),ms=o.timeoutMs??300000
  if(sha!==undefined&&!/^[a-f0-9]{64}$/.test(sha)||!Number.isInteger(ms)||ms<1000||ms>1800000)return result('execution_failed')
  if(o.signal.aborted)return result('cancelled')
  const sender=host.sender,label=o.label,to=Object.freeze({label:o.to.label,address:o.to.address,port:o.to.port,certificate:o.to.certificate}),name=file.name
  const local=new AbortController(),timeout=setTimeout(()=>local.abort('timeout'),ms)
  active=true
  const cancel=()=>local.abort('stop');let offBackground=()=>{}
  let id='',opened=false,opening:Promise<void>|undefined,offProgress=()=>{},stopWait=()=>{}
  const aborted=new Promise<never>((_,reject)=>{stopWait=()=>reject(Error('stopped'));local.signal.addEventListener('abort',stopWait,{once:true})})
  const wait=<T>(p:Promise<T>)=>Promise.race([p,aborted])
  try{
    offBackground=host.onBackground(cancel);o.signal.addEventListener('abort',cancel,{once:true})
    if(o.signal.aborted)cancel()
    const yes=await wait(Promise.resolve().then(()=>o.confirm(Object.freeze({to:to.label,address:to.address,port:to.port,fingerprint:fp,name,size}))))
    if(yes!==true||local.signal.aborted)return result('cancelled')
    if(to.address!=='127.0.0.1'&&to.address!=='::1'&&await wait(host.permission())!==true)return result('permission_denied')
    if(!host.foreground()||local.signal.aborted)return result('cancelled')
    const mine=fingerprint((await wait(host.getIdentity())).fingerprint)
    if(!/^[a-f0-9]{64}$/.test(mine)||mine===fp)return result('execution_failed')
    const random=host.randomBytes(16);if(random.length!==16)return result('execution_failed')
    id=Array.from(random,n=>n.toString(16).padStart(2,'0')).join('')
    opening=sender.open(id,to.address,to.port,to.certificate,fp,ms);await wait(opening);opened=true
    if(local.signal.aborted||!host.foreground())return result('cancelled')
    const reply=await wait(sender.prepare(id,JSON.stringify({info:{alias:label,version:'2.2',deviceType:'mobile',deviceModel:null,port:53317,fingerprint:mine,protocol:'https',download:false},
      files:{'selected-file':{id:'selected-file',fileName:name,fileType:'application/octet-stream',size,sha256:sha??null}}})))
    if(reply.status===403)return {ok:true,value:{state:'declined',bytes:0}}
    if(reply.status===204)return {ok:true,value:{state:'no_transfer_needed',bytes:0}}
    if(reply.status!==200||typeof reply.json!=='string'||reply.json.length>16384)return result('execution_failed')
    const meta=JSON.parse(reply.json), key=meta?.files?.['selected-file']
    if(!token(meta?.sessionId)||!token(key)||Object.keys(meta.files).length!==1||local.signal.aborted||!host.foreground())return result('execution_failed')
    let last=0
    offProgress=sender.progress((task,n)=>{if(task!==id||local.signal.aborted||!Number.isSafeInteger(n)||n<=last||n>size)return
      last=n;try{o.onProgress?.(n,size)}catch{/* 进度 UI 不改变已发字节。 */}})
    // URI 第一次交给原生读文件路径严格在双方同意之后；申请和准备消息绝不携带本地路径。
    const uploaded=await wait(sender.upload(id,meta.sessionId,key,f,size))
    if(uploaded.status!==200&&uploaded.status!==204||uploaded.bytes!==size||local.signal.aborted)return result('execution_failed')
    return {ok:true,value:{state:'received',bytes:size}}
  }catch{return result(local.signal.aborted?(local.signal.reason==='timeout'?'unavailable':'cancelled'):'execution_failed')}
  finally{
    clearTimeout(timeout);o.signal.removeEventListener('abort',cancel);local.signal.removeEventListener('abort',stopWait);try{offProgress()}catch{};try{offBackground()}catch{}
    if(id&&(opened||opening)){try{await sender.close(id)}catch{/* Native paths also expire. */}
      if(!opened&&opening)void opening.then(()=>sender.close(id),()=>{}).catch(()=>{})}
    active=false
  }
}
