import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'
import { messageSession, webDigest, digestBytes, type NearbyChat, type ChatHandlers, type ChatDigest } from './messaging.ts'

/** 原生模板自动提供数据通道和系统 SHA-256；不安装全局 WebRTC，也不申请音视频权限。 */
export type NativeChatRuntime = {
  available(): boolean
  createConnection: (configuration:RTCConfiguration) => RTCPeerConnection
  sha256: ChatDigest
}
let nativeRuntime: NativeChatRuntime | undefined
/** 自建宿主按需注入系统实现。注册只保存工厂，不建立连接。 */
export function configureNativeChat(runtime: NativeChatRuntime) { nativeRuntime=runtime }

const protocol='sindremobile.chat.1', marker='sindre-peer/2 ', oldMarker='sindre-peer/1 '
export type NearbyChatOptions = ChatHandlers & {
  /** 不填代表邀请方；接收方传入从已选对端当面/经可信渠道获得的邀请。 */
  invite?: string
  /** 展示当前设备的邀请/答复；邀请方还需返回对方的答复。SDK 不替用户上传信令。 */
  exchange: (value:string, role:'invite'|'reply', signal:AbortSignal) => string | void | Promise<string|void>
  /** 必须向用户显示双方一致的核对码，独立核对并点同意。 */
  confirm: (value:Readonly<{code:string}>, signal:AbortSignal) => boolean | Promise<boolean>
  signal?: AbortSignal
  timeoutMs?: number
  /** 已有原生 WebRTC 宿主按标准接口注入；默认使用当前宿主实现。 */
  createConnection?: (configuration:RTCConfiguration) => RTCPeerConnection
}
class JoinFault extends Error { readonly reason:Reason;constructor(reason:Reason){super(reason);this.reason=reason} }
const bad = () => new JoinFault('execution_failed')
function privateAddress(address:string) {
  if(typeof address!=='string'||address.length>253)return false
  const s=address.toLowerCase()
  if(/^[a-z0-9-]{1,63}\.local\.?$/.test(s))return true
  if(s.includes(':')){
    if(!/^[a-f\d:]+$/.test(s))return false
    try{const parsed=new URL('https://['+s+']/').hostname.slice(1,-1)
      return parsed==='::1'||/^(?:fc|fd)[0-9a-f]{2}:|^fe[89ab][0-9a-f]:/.test(parsed)
    }catch{return false}
  }
  const parts=s.split('.')
  if(parts.length!==4||parts.some(v=>!/^\d{1,3}$/.test(v)||v!==String(Number(v))||Number(v)>255))return false
  const [a,b]=parts.map(Number)
  return a===10||a===127||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168
}
function description(source:unknown,type:'offer'|'answer') {
  if(typeof source!=='string'||source.length>32768)throw bad()
  const version=source.startsWith(marker)?marker:source.startsWith(oldMarker)?oldMarker:undefined
  if(!version)throw bad()
  const doc=JSON.parse(source.slice(version.length))
  if(doc?.type!==type||typeof doc.sdp!=='string'||doc.sdp.length>31000)throw bad()
  const lines:string[]=doc.sdp.split(/\r?\n/)
  const media=lines.filter(l=>l.startsWith('m='))
  if(media.length!==1||!/^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel$/.test(media[0])||
    lines.some(l=>l.startsWith('a=ice-lite')||l.startsWith('a=remote-candidates:')))throw bad()
  const candidates=lines.filter(l=>l.startsWith('a=candidate:'))
  if(!candidates.length||candidates.length>32)throw new JoinFault('unavailable')
  for(const candidate of candidates){
    const v=candidate.trim().split(/\s+/)
    if(v[6]!=='typ'||v[7]!=='host'||!['udp','tcp'].includes(v[2]?.toLowerCase())||!privateAddress(v[4]))throw bad()
  }
  for(const line of lines.filter(l=>l.startsWith('c='))){
    const ip=line.split(/\s+/)[2]
    if(ip!=='0.0.0.0'&&ip!=='::'&&!privateAddress(ip))throw bad()
  }
  const fingerprints=lines.filter(l=>l.startsWith('a=fingerprint:'))
  if(fingerprints.length!==1)throw bad()
  const fp=/^a=fingerprint:sha-256 ((?:[0-9a-f]{2}:){31}[0-9a-f]{2})$/i.exec(fingerprints[0])
  if(!fp)throw bad()
  return { version,compact:doc.code==='hash', rtc:{type,sdp:doc.sdp} as RTCSessionDescriptionInit, fingerprint:fp[1].replaceAll(':','').toUpperCase() }
}
/** 校验输入确为本库当面交换的受约束 SDP，不解释为 URL 或命令。 */
export function inspectChatSignal(source:string,role:'invite'|'reply'){description(source,role==='invite'?'offer':'answer')}
function currentNative(){
  try{return nativeRuntime?.available()?nativeRuntime:undefined}catch{return undefined}
}
export function chatDigest(){return webDigest()??currentNative()?.sha256}
function deferred<T>() {
  let resolve!:(value:T)=>void,reject!:(e:unknown)=>void
  const promise=new Promise<T>((a,b)=>{resolve=a;reject=b})
  void promise.catch(()=>{})
  return {promise,resolve,reject}
}
async function comparison(offer:string,answer:string,compact:boolean,digest:ChatDigest|undefined) {
  if(!compact || !digest)return [offer,answer].join(' / ')
  const pair=new Uint8Array((offer+answer).match(/../g)!.map(x=>parseInt(x,16)))
  const hash=await digestBytes(digest,pair)
  const digits=Array.from(hash.slice(0,8),x=>x.toString(16).padStart(2,'0')).join('').toUpperCase()
  return digits.match(/.{4}/g)!.join(' ')
}
/** 用户选定的两端离线交换信令并核对同一码；不使用公网服务器、媒体采集或静默信任。 */
export async function chat(options:NearbyChatOptions):Promise<Result<NearbyChat>> {
  const fail=(reason:Reason)=>capabilityFailure<NearbyChat>('nearby.chat','peer',reason,{
    unsupported:'当前端没有已接入的 WebRTC 数据通道；不会改用云中转。',permission_denied:'双方尚未确认同一码，未建立会话。',
    unavailable:'没有可用的局域网连接，或等待超时。',execution_failed:'邀请/答复或连接不符合此局域网会话要求。',cancelled:'本次会话已取消。',
  }[reason])
  if(!options||typeof options.exchange!=='function'||typeof options.confirm!=='function')return fail('permission_denied')
  if(options.signal?.aborted)return fail('cancelled')
  const native=currentNative()
  const open = options.createConnection ?? native?.createConnection ??
    (typeof RTCPeerConnection==='function' ? (config:RTCConfiguration)=>new RTCPeerConnection(config) : undefined)
  const digest = webDigest() ?? native?.sha256
  if(typeof AbortController!=='function' || !open)return fail('unsupported')
  const ms=options.timeoutMs??120000
  if(!Number.isInteger(ms)||ms<1||ms>300000)return fail('execution_failed')
  const offerer=options.invite===undefined,ctl=new AbortController(),end=deferred<never>()
  const ready=deferred<RTCDataChannel>(),approved=deferred<void>()
  let pc:RTCPeerConnection|undefined,dc:RTCDataChannel|undefined,session:NearbyChat|undefined,closed=false,localOk=false,remoteOk=false
  let stopped:Reason|undefined
  function disconnect() {
    if(closed)return
    closed=true;ctl.abort()
    try{dc?.close()}catch{};try{pc?.close()}catch{}
  }
  function interrupt(reason:Reason){
    stopped??=reason;end.reject(new JoinFault(stopped))
    if(session)session.close();else disconnect()
  }
  function live(){if(closed)throw new JoinFault(stopped??'cancelled')}
  const abort=()=>interrupt('cancelled')
  options.signal?.addEventListener('abort',abort,{once:true})
  const timer=setTimeout(()=>interrupt('unavailable'),ms)
  const local:RTCConfiguration={iceServers:[],iceTransportPolicy:'all',bundlePolicy:'max-bundle'}
  function handshake(e:MessageEvent){
    if(e.data!=='sindre-peer-confirmed-v1'||remoteOk){interrupt('execution_failed');return}
    remoteOk=true
    if(localOk)approved.resolve()
  }
  function bind(channel:RTCDataChannel,fixed:boolean) {
    // 原生 libwebrtc 将可靠通道的未设置值返回 -1；只对本端显式建立的固定通道接受该约定。
    const unlimited=(value:number|null)=>value==null||(fixed&&value===-1)
    if(closed||dc||channel.label!==protocol||channel.protocol!==protocol||!channel.ordered||
      (fixed&&(!channel.negotiated||channel.id!==0))||!unlimited(channel.maxRetransmits)||!unlimited(channel.maxPacketLifeTime)){try{channel.close()}catch{};interrupt('execution_failed');return}
    dc=channel
    dc.binaryType='arraybuffer'
    dc.addEventListener('message',handshake)
    dc.addEventListener('close',()=>{if(!closed)interrupt('unavailable')})
    dc.addEventListener('error',()=>{if(!closed)interrupt('unavailable')})
    if(dc.readyState==='open')ready.resolve(dc);else dc.addEventListener('open',()=>ready.resolve(channel),{once:true})
  }
  async function connect():Promise<NearbyChat>{
    const incoming=!offerer?description(options.invite,'offer'):undefined
    pc=open!(local)
    const current=pc;live()
    const gathered=deferred<void>()
    const gather=()=>{if(current.iceGatheringState==='complete')gathered.resolve()}
    current.addEventListener('icegatheringstatechange',gather)
    current.addEventListener('connectionstatechange',()=>{if(current.connectionState==='failed'&&!closed)interrupt('unavailable')})
    // Android 的 DCEP 入站元数据不含子协议。双方各自显式建立同一个可靠通道，
    // 不用“相信未知协议”作为兼容方式；浏览器仍可接收本分支的早期 v1 邀请。
    const version=incoming?.version??marker, fixed=version===marker
    current.addEventListener('datachannel',e=>{if(fixed||offerer){e.channel.close();interrupt('execution_failed')}else bind(e.channel,false)})
    if(fixed)bind(current.createDataChannel(protocol,{ordered:true,protocol,negotiated:true,id:0}),true)
    if(!offerer)await current.setRemoteDescription(incoming!.rtc)
    live()
    await current.setLocalDescription(offerer?await current.createOffer():await current.createAnswer());live();gather()
    const iceDeadline=setTimeout(()=>gathered.reject(new JoinFault('unavailable')),Math.min(8000,ms))
    try{await Promise.race([gathered.promise,end.promise])}finally{clearTimeout(iceDeadline)}
    live()
    current.removeEventListener('icegatheringstatechange',gather)
    const localDescription=current.localDescription
    if(!localDescription)throw bad()
    const packed=version+JSON.stringify({type:localDescription.type,sdp:localDescription.sdp,code:digest?'hash':'full'})
    const own=description(packed,offerer?'offer':'answer')
    const reply=await options.exchange(packed,offerer?'invite':'reply',ctl.signal);live()
    const remote=offerer?description(reply,'answer'):incoming!
    if(own.version!==remote.version)throw bad()
    if(offerer)await current.setRemoteDescription(remote.rtc)
    live()
    const code=await comparison(offerer?own.fingerprint:remote.fingerprint,offerer?remote.fingerprint:own.fingerprint,own.compact&&remote.compact,digest)
    if(await options.confirm(Object.freeze({code}),ctl.signal)!==true)throw new JoinFault('permission_denied')
    live()
    const channel=await Promise.race([ready.promise,end.promise]);live()
    localOk=true;channel.send('sindre-peer-confirmed-v1')
    if(remoteOk)approved.resolve()
    await Promise.race([approved.promise,end.promise]);live()
    channel.removeEventListener('message',handshake)
    session=messageSession(channel,offerer?'a':'b',options,disconnect,digest)
    return session
  }
  try{return {ok:true,value:await Promise.race([connect(),end.promise])}}
  catch(error){disconnect();return fail(error instanceof JoinFault?error.reason:'execution_failed')}
  finally{clearTimeout(timer);options.signal?.removeEventListener('abort',abort)}
}
