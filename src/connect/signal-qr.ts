import type qrGenerator from 'qrcode-generator'
import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'
import { chatDigest, inspectChatSignal } from './chat.ts'
import { digestBytes } from './messaging.ts'

type SignalRole='invite'|'reply'
export type SignalImage=Readonly<{ imageUri:string; width:number; index:number; total:number }>
export type SignalPages=Readonly<{ total:number; page(index:number):Result<SignalImage>; close():void }>
export type ScanProgress=Readonly<{ received:number; total:number; signal?:string }>
const width=512, max=64, lifetime=300_000, prefix='SMQ1/'
const pattern=/^SMQ1\/([a-f0-9]{64})\/([1-9][0-9]?)\/([1-9][0-9]?)\/([\x20-\x7e]{1,512})$/
const reasons={unsupported:'当前端缺少离线扫码交换所需的宿主能力，可改用当面文本交换。',cancelled:'本次扫码交换已取消。',
  permission_denied:'未获得本次扫码授权。',unavailable:'本次扫码交换已结束、过期或正在读取。',execution_failed:'不是同一份有效邀请或答复。'}
const fail=<T>(reason:Reason)=>capabilityFailure<T>('nearby.signalQR','peer',reason,reasons[reason])
const ok=<T>(value:T):Result<T>=>({ok:true,value})
function checkRole(value:unknown): value is SignalRole {return value==='invite'||value==='reply'}
async function signature(source:string,digest:NonNullable<ReturnType<typeof chatDigest>>) {
  // SDP / JSON 在生成时为可打印 ASCII；使用宿主摘要识别混入或损坏的页，不替代身份核对。
  return Array.from(await digestBytes(digest,Uint8Array.from(source,x=>x.charCodeAt(0))),n=>n.toString(16).padStart(2,'0')).join('')
}

export function renderQrImage(qr:typeof qrGenerator,text:string){
  const code=qr(0,'M');code.addData(text,'Byte');code.make()
  // 四模块静区且每模块四像素；业务应保持正方形、黑白对比，不裁边。
  return {width:(code.getModuleCount()+8)*4,imageUri:code.createDataURL(4,16)}
}

/** 在本机把 nearby.chat 交出的信令制成分页二维码；按需画当前页，不上传地址或自动调用相机。页码从 1 开始。 */
export async function getSignalCodes(source:string,role:SignalRole):Promise<Result<SignalPages>> {
  if(!checkRole(role)||typeof source!=='string'||source.length>width*max||!/^[\x20-\x7e]+$/.test(source))return fail('execution_failed')
  try {inspectChatSignal(source,role)}catch{return fail('execution_failed')}
  const digest=chatDigest()
  if(!digest)return fail('unsupported')
  try{
    const tag=await signature(source,digest), {default:qr}=await import('qrcode-generator')
    const total=Math.ceil(source.length/width),expires=Date.now()+lifetime
    let signal=source
    const close=()=>{signal=''}
    return ok(Object.freeze({total,close,page(index:number):Result<SignalImage>{
      if(!signal||Date.now()>=expires){close();return fail('unavailable')}
      if(!Number.isInteger(index)||index<1||index>total)return fail('execution_failed')
      try{
        const part=signal.slice((index-1)*width,index*width)
        return ok(Object.freeze({index,total,...renderQrImage(qr,prefix+tag+'/'+index+'/'+total+'/'+part)}))
      }catch{return fail('execution_failed')}
    }}))
  }catch{return fail('execution_failed')}
}

/** 一个控制器只读本次选定设备的一份邀请或答复；允许乱序和重扫。每次 scanNext 须由用户主动触发。 */
export function createSignalScanner(role:SignalRole) {
  const parts=new Map<number,string>(),expires=Date.now()+lifetime
  let tag='',total=0,busy=false,ended=false,stopRead:(()=>void)|undefined
  const finish=()=>{ended=true;parts.clear();tag=''}
  const close=()=>{finish();stopRead?.()}
  function active(){if(Date.now()>=expires)close();return !ended}
  async function consume(text:string):Promise<Result<ScanProgress>>{
    if(typeof text!=='string'||text.length>600)return fail('execution_failed')
    const match=pattern.exec(text)
    if(!match||!checkRole(role))return fail('execution_failed')
    const [,key,idx,count,chunk]=match,i=Number(idx),n=Number(count)
    if(n>max||i>n||(i<n&&chunk.length!==width)||(tag&&(key!==tag||n!==total))||
      (parts.has(i)&&parts.get(i)!==chunk))return fail('execution_failed')
    const digest=chatDigest()
    if(!digest)return fail('unsupported')
    tag=key;total=n;parts.set(i,chunk)
    if(parts.size<n)return ok(Object.freeze({received:parts.size,total:n}))
    const signal=Array.from({length:n},(_,j)=>parts.get(j+1)).join('')
    try{
      const checked=await signature(signal,digest)
      if(!active())return fail('unavailable')
      if(checked!==tag){close();return fail('execution_failed')}
      inspectChatSignal(signal,role);finish()
      return ok(Object.freeze({received:n,total:n,signal}))
    }catch{close();return fail('execution_failed')}
  }
  async function once(get:()=>Promise<Result<string>>):Promise<Result<ScanProgress>>{
    if(!active()||busy)return fail('unavailable')
    if(!checkRole(role))return fail('execution_failed')
    busy=true
    let timer:ReturnType<typeof setTimeout>|undefined
    const stopped=new Promise<Result<string>>(resolve=>{
      stopRead=()=>resolve(fail('unavailable'));timer=setTimeout(close,Math.max(0,expires-Date.now()))
    })
    try{const result=await Promise.race([get(),stopped]);if(!active())return fail('unavailable');return result.ok?await consume(result.value):fail(result.reason)}
    catch{return fail('execution_failed')}finally{if(timer)clearTimeout(timer);stopRead=undefined;busy=false}
  }
  return Object.freeze({close,
    /** 应用已有扫码页，可把一次扫码所得文本交进来；不打开链接，不处理任意码。 */
    add:(text:string)=>once(async()=>ok(text)),
    /** 默认复用 hardware/camera；不循环申请权限，平台缺失时允许改用文本交换。 */
    scanNext:(read?:()=>Promise<Result<string>>)=>once(read??(async()=>{
      try{const { camera }=await import('sindremobile/hardware/camera');return await camera.scanQRCode()}
      catch{return fail<string>('unsupported')}
    })),
  })
}
