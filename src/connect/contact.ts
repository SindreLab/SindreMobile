import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'
import { isVerifiedChat } from './room.ts'
import { validChatFile, type ChatFile, type ChatFileOptions, type NearbyChat } from './messaging.ts'
import { renderQrImage } from './signal-qr.ts'

type RecordData=Readonly<{type:Uint8Array;payload:Uint8Array}>
type ReadOptions=Readonly<{signal:AbortSignal;timeoutMs:number}>
export type NearbyContact=Readonly<{id:string;name:string;peer:NearbyChat}>
export type ContactCard=Readonly<{text:string;ndef:RecordData;imageUri:string;width:number}>
export type ContactPrompt=Readonly<{id:string;name:string;file:Readonly<{name:string;size:number}>}>
type SendOptions=Omit<ChatFileOptions,'confirm'>&{
  contacts:readonly NearbyContact[]
  confirm:(selected:ContactPrompt)=>boolean|Promise<boolean>
  /** 仅限制相机或标签读取等待；发送时沿用文件传输自己的超时与取消约定。 */
  timeoutMs?:number
}
export type ScanSendOptions=SendOptions&{read?:(options:ReadOptions)=>Promise<Result<string>>}
export type TouchSendOptions=SendOptions&{read?:(options:ReadOptions)=>Promise<Result<readonly RecordData[]>>}

const prefix='sindremobile-contact:1:',idPattern=/^[A-Za-z0-9_-]{8,64}$/
const reasons:Record<Reason,string>={unsupported:'本机没有可用读取器或尚未建立经过确认的联系人会话。',unavailable:'没有匹配的已配对联系人，或读取等待已结束。',
  cancelled:'本次操作已取消。',permission_denied:'需要用户确认向所选联系人发送。',execution_failed:'文件、联系人列表或近场卡片无效。'}
const ok=<T>(value:T):Result<T>=>({ok:true,value})
const fail=<T>(reason:Reason)=>capabilityFailure<T>('nearby.contactSend','peer',reason,reasons[reason])
const validId=(x:unknown):x is string=>typeof x==='string'&&idPattern.test(x)
export const validContactName=(x:unknown):x is string=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=64&&
  !/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(x)
function cardId(text:unknown){
  if(typeof text!=='string'||text.length>prefix.length+64||!text.startsWith(prefix))return undefined
  const id=text.slice(prefix.length);return validId(id)?id:undefined
}

/** 给约定好的短 ID 生成同内容二维码与 NFC Forum Text 记录。不会读取或写入标签，也不包含姓名、地址或文件。 */
export async function getContactCard(id:string):Promise<Result<ContactCard>>{
  if(!validId(id))return fail('execution_failed')
  const text=prefix+id
  try{
    const {default:qr}=await import('qrcode-generator')
    const ndef=Object.freeze({type:Uint8Array.of(0x54),payload:Uint8Array.of(2,0x65,0x6e,...Array.from(text,c=>c.charCodeAt(0)))})
    return ok(Object.freeze({text,ndef,...renderQrImage(qr,text)}))
  }catch{return fail('execution_failed')}
}

// 只识别本库短卡片的 ASCII 子集，支持常见 UTF-8 和带/不带 BOM 的 NFC Text UTF-16。URI 记录永不打开。
function ndefCard(records:readonly RecordData[]):Result<string>{
  if(!Array.isArray(records)||records.length<1||records.length>16)return fail('execution_failed')
  const ids=new Set<string>()
  for(const r of records){
    if(!(r?.type instanceof Uint8Array)||r.type.length!==1||r.type[0]!==0x54)continue
    const b=r.payload
    if(!(b instanceof Uint8Array)||b.length<2||b.length>256||(b[0]&64))continue
    const lang=b[0]&63,start=1+lang
    if(start>=b.length||[...b.subarray(1,start)].some(v=>!(v===45||(v>=48&&v<=57)||(v>=65&&v<=90)||(v>=97&&v<=122))))continue
    let text='',off=start,valid=true
    if(b[0]&128){
      const le=b[off]===255&&b[off+1]===254,be=b[off]===254&&b[off+1]===255
      if(le||be)off+=2
      if((b.length-off)%2)continue
      for(;off<b.length;off+=2){const hi=b[off+(le?1:0)],ch=b[off+(le?0:1)]
        if(hi!==0||ch<32||ch>126){valid=false;break}text+=String.fromCharCode(ch)}
    }else for(;off<b.length;off++){const ch=b[off];if(ch<32||ch>126){valid=false;break}text+=String.fromCharCode(ch)}
    const id=valid?cardId(text):undefined;if(id)ids.add(id)
  }
  return ids.size===1?ok([...ids][0]):fail('execution_failed')
}

async function selectAndSend(file:ChatFile,opts:SendOptions,select:(s:ReadOptions)=>Promise<Result<string>>):Promise<Result<void>>{
  if(!validChatFile(file)||!opts||!Array.isArray(opts.contacts)||opts.contacts.length<1||opts.contacts.length>64)return fail('execution_failed')
  if(typeof opts.confirm!=='function')return fail('permission_denied')
  if(opts.signal?.aborted)return fail('cancelled')
  if(typeof AbortController!=='function')return fail('unsupported')
  const timeoutMs=opts.timeoutMs??30000
  if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000)return fail('execution_failed')
  const contacts=new Map<string,NearbyContact>(),sessions=new Set<NearbyChat>()
  for(const c of opts.contacts){
    if(!c||!validId(c.id)||!validContactName(c.name)||contacts.has(c.id)||sessions.has(c.peer))return fail('execution_failed')
    if(!isVerifiedChat(c.peer))return fail('unsupported')
    contacts.set(c.id,Object.freeze({id:c.id,name:c.name,peer:c.peer}));sessions.add(c.peer)
  }
  // 读取相机/标签前固定文件和已确认的联系人映射；选择期间页面更新不能替换收件人或文件。
  const snapshot={name:file.name,bytes:new Uint8Array(file.bytes)},controller=new AbortController()
  let stop!:(reason:Reason)=>void
  const ended=new Promise<Result<string>>(done=>{stop=reason=>{if(controller.signal.aborted)return;done(fail(reason));controller.abort()}})
  const abort=()=>stop('cancelled'),timer=setTimeout(()=>stop('unavailable'),timeoutMs)
  opts.signal?.addEventListener('abort',abort,{once:true});if(opts.signal?.aborted)abort()
  let id:Result<string>
  try{
    id=await Promise.race([ended,Promise.resolve().then(()=>controller.signal.aborted?fail<string>('cancelled'):select({signal:controller.signal,timeoutMs}))])
  }catch{return fail('execution_failed')}
  finally{clearTimeout(timer);opts.signal?.removeEventListener('abort',abort)}
  if(!id.ok)return fail(id.reason)
  if(opts.signal?.aborted)return fail('cancelled')
  const contact=contacts.get(id.value)
  if(!contact)return fail('unavailable')
  return contact.peer.sendFile(snapshot,{signal:opts.signal,onProgress:opts.onProgress,onResume:opts.onResume,resume:opts.resume,
    confirm:meta=>opts.confirm(Object.freeze({id:contact.id,name:contact.name,file:meta}))})
}

/** 用户点击后扫联系人二维码，核对本地联系人并发送。示例：nearby.scanSend(file,{contacts,confirm})。 */
export function scanSend(file:ChatFile,options:ScanSendOptions):Promise<Result<void>>{
  return selectAndSend(file,options,async input=>{
    const scan=options.read??(async()=>{try{const {camera}=await import('sindremobile/hardware/camera');return await camera.scanQRCode()}
      catch{return fail<string>('unsupported')}})
    const r=await scan(input);if(!r.ok)return r
    const id=cardId(r.value);return id?ok(id):fail('execution_failed')
  })
}
/** 用户点击后轻触已写入本库 Text 记录的 NFC 标签，再核对收件人。示例：nearby.touchSend(file,{contacts,confirm,read:nfc.read})。 */
export function touchSend(file:ChatFile,options:TouchSendOptions):Promise<Result<void>>{
  return selectAndSend(file,options,async input=>{
    if(typeof options.read!=='function')return fail('unsupported') // 未接入 NFC 的构建仍可扫码，不会加载原生依赖。
    const r=await options.read(input);return r.ok?ndefCard(r.value):r
  })
}
