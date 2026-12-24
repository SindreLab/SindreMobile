import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'
import { isVerifiedChat, type RoomMember } from './room.ts'
import { validContactName } from './contact.ts'
import { validChatFile, type ChatFile, type ChatFileOptions } from './messaging.ts'

type Selected={to:RoomMember;signal?:AbortSignal}
type Prompt<T>=Readonly<{to:string;value:T}>
type FileInfo=Readonly<{name:string;size:number}>
export type FileSendOptions=Selected&Omit<ChatFileOptions,'confirm'>&{confirm:(item:Prompt<FileInfo>)=>boolean|Promise<boolean>}
export type BatchDelivery=Readonly<{index:number;name:string;state:'delivered'|'declined'|'failed'|'not_attempted';reason?:Reason}>
export type FileBatch=Readonly<{state:'delivered'|'partial'|'undelivered';files:readonly BatchDelivery[]}>
type BatchOptions=Selected&{confirm:(item:Prompt<readonly FileInfo[]>)=>boolean|Promise<boolean>
  onProgress?:(stage:Readonly<{index:number;count:number;sent:number;size:number}>)=>void;resume?:boolean}
export type ClipboardShareOptions=Selected&{
  /** 用户看到完整文本与明确目标，再决定是否发送。 */
  confirm:(item:Prompt<string>)=>boolean|Promise<boolean>
  /** 可选系统粘贴控件。提供 text 可在无法直接读剪贴板的平台使用手动粘贴，绝不自动降级读取。 */
  text?:string;read?:()=>Promise<Result<string>>
}
const fail=<T>(reason:Reason)=>capabilityFailure<T>('nearby.send','peer',reason,{
  unsupported:'需要本机支持的能力及已确认的单聊。',unavailable:'所选联系人、操作或剪贴板暂不可用。',
  cancelled:'已取消，未自动重试或转给他人。',permission_denied:'需要用户明确同意发送给所选联系人。',execution_failed:'请选择有效的内容及联系人。'}[reason])
const ok=<T>(value:T):Result<T>=>({ok:true,value})
function target(options:Selected):Result<RoomMember>{
  const row=options?.to
  if(!row||!validContactName(row.name))return fail('execution_failed')
  if(options.signal?.aborted)return fail('cancelled')
  return isVerifiedChat(row.peer)?ok(Object.freeze({name:row.name,peer:row.peer})):fail('unsupported')
}
// 打开本机选择/确认对话框后用户可能离开；取消或超时后忽略迟到的回复，不触发网络发送。
async function wait<T>(read:()=>T|Promise<T>,signal?:AbortSignal):Promise<Result<T>>{
  if(signal?.aborted)return fail('cancelled')
  let abort!:()=>void,timer:ReturnType<typeof setTimeout>
  const stopped=new Promise<Result<T>>(done=>{abort=()=>done(fail('cancelled'));timer=setTimeout(()=>done(fail('unavailable')),60000)})
  signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort()
  try{return await Promise.race([stopped,Promise.resolve().then(()=>signal?.aborted?fail<T>('cancelled'):Promise.resolve(read()).then(ok))])}
  catch{return fail('execution_failed')}finally{clearTimeout(timer!);signal?.removeEventListener('abort',abort)}
}

/** 向页面上明确选中的已配对联系人发普通文字。示例：nearby.sendText('到啦',{to:contact})。 */
export function sendText(text:string,options:Selected):Promise<Result<void>>{
  const selected=target(options)
  return selected.ok?selected.value.peer.sendText(text,{signal:options.signal}):Promise.resolve(selected)
}
/** 同一单文件接口；确认框包含本地联系人名、文件名和字节数。 */
export function sendFile(file:ChatFile,options:FileSendOptions):Promise<Result<void>>{
  const selected=target(options)
  if(!selected.ok)return Promise.resolve(selected)
  if(typeof options.confirm!=='function')return Promise.resolve(fail('permission_denied'))
  const {value:to}=selected
  return to.peer.sendFile(file,{...options,confirm:value=>options.confirm(Object.freeze({to:to.name,value}))})
}
/** 用户确认一份精确清单后顺序发送，接收端逐文件决定；中断时每个文件都有独立状态，不自动重试。 */
export async function sendFiles(input:readonly ChatFile[],options:BatchOptions):Promise<Result<FileBatch>>{
  const selected=target(options)
  if(!selected.ok)return selected
  if(typeof options.confirm!=='function')return fail('permission_denied')
  if(!Array.isArray(input)||input.length<1||input.length>16||input.some(f=>!validChatFile(f))||
    input.reduce((n,f)=>n+f.bytes.byteLength,0)>16*1024*1024)return fail('execution_failed')
  const {value:to}=selected,files=input.map(f=>({name:f.name,bytes:new Uint8Array(f.bytes)}))
  const manifest=Object.freeze(files.map(f=>Object.freeze({name:f.name,size:f.bytes.byteLength})))
  const agreed=await wait(()=>options.confirm(Object.freeze({to:to.name,value:manifest})),options.signal)
  if(!agreed.ok)return agreed
  if(agreed.value!==true)return fail('cancelled')
  const states:BatchDelivery[]=[]
  let stopped:Reason|undefined
  for(let index=0;index<files.length;index++){
    const file=files[index];if(options.signal?.aborted)stopped='cancelled'
    if(stopped){states.push(Object.freeze({index,name:file.name,state:'not_attempted',reason:stopped}));continue}
    // 只复用用户刚看过的冻结清单；对端的逐文件确认仍是必需的。
    const sent=await to.peer.sendFile(file,{signal:options.signal,resume:options.resume,confirm:()=>true,
      onProgress:(sent,size)=>options.onProgress?.(Object.freeze({index,count:files.length,sent,size}))})
    if(sent.ok){states.push(Object.freeze({index,name:file.name,state:'delivered'}));continue}
    const declined=sent.reason==='permission_denied'
    states.push(Object.freeze({index,name:file.name,state:declined?'declined':'failed',reason:sent.reason}))
    if(!declined)stopped=sent.reason
  }
  const n=states.filter(s=>s.state==='delivered').length
  return ok(Object.freeze({state:n===states.length?'delivered':n?'partial':'undelivered',files:Object.freeze(states)}))
}

/** 从用户点击开始，先本地预览一次剪贴板内容与收件人，确认后才发为普通消息；不监听剪贴板、不写入接收方剪贴板。 */
export async function shareClipboard(options:ClipboardShareOptions):Promise<Result<void>>{
  const selected=target(options)
  if(!selected.ok)return selected
  if(typeof options.confirm!=='function')return fail('permission_denied')
  const {value:to}=selected
  let text=options.text
  if(text===undefined){
    const read=options.read??(async()=>{try{const {clipboard}=await import('sindremobile/system/actions');return await clipboard.read()}
      catch{return fail<string>('unsupported')}})
    const system=await wait(read,options.signal);if(!system.ok)return system
    if(!system.value.ok)return fail(system.value.reason)
    text=system.value.value
  }
  if(typeof text!=='string'||!text.trim()||text.length>4096||text.includes('\0'))return fail('execution_failed')
  const shown=Object.freeze({to:to.name,value:text}),agreed=await wait(()=>options.confirm(shown),options.signal)
  if(!agreed.ok)return agreed
  return agreed.value===true?to.peer.sendText(text,{signal:options.signal}):fail('cancelled')
}
