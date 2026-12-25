import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'
import { wechat } from '../platform/wechat.ts'
import { callKinds, connectPeer, type CallMode, type NearbyChatOptions } from './chat.ts'
import type { NearbyChat } from './messaging.ts'

type State = 'ready'|'starting'|'sending'|'viewing'|'closed'
export type NearbyCallMode = CallMode
export type NearbyCall = Readonly<{
  mode: CallMode
  role: 'caller'|'guest'
  readonly state: State
  /** 对端同意的轨道；浏览器可赋给 video.srcObject，RN 可传给 RTCView。 */
  remoteStream: MediaStream | null
  /** 仅响应本地“打开麦克风 / 摄像头 / 选择共享画面”按钮。屏幕接收方不采集。 */
  start(): Promise<Result<void>>
  /** 终止本次共享或通话，并释放本机设备；可重复调用。 */
  stop(): void
  ended: Promise<void>
}>
export type NearbyCallOptions = Pick<NearbyChatOptions,'invite'|'exchange'|'signal'|'timeoutMs'> & {
  mode: CallMode
  confirm:(detail:Readonly<{code:string;mode:CallMode;role:'caller'|'guest'}>,signal:AbortSignal)=>boolean|Promise<boolean>
}
/** App 宿主只登记官方系统接口。captureDisplay 必须由系统选择器授权、可见且可由用户停止。 */
export type NativeCallHost = {
  available(): boolean
  foreground(): boolean
  onBackground(stop:()=>void):()=>void
  createStream(tracks:MediaStreamTrack[]):MediaStream
  captureUser(constraints:{audio:boolean;video:boolean}):Promise<MediaStream>
  captureDisplay?:()=>Promise<MediaStream>
  release?:(stream:MediaStream,owned:boolean)=>void
}
let nativeHost:NativeCallHost|undefined
export function configureNativeCall(host:NativeCallHost|undefined){nativeHost=host}

type Host = {
  foreground:()=>boolean
  createStream:(tracks:MediaStreamTrack[])=>MediaStream
  captureUser?:NativeCallHost['captureUser']
  captureDisplay?:NativeCallHost['captureDisplay']
  release?:NativeCallHost['release']
  onExit?:(close:()=>void,mode:CallMode)=>()=>void
}
function hostFor():Host|undefined {
  if(wechat().platform==='WEAPP')return
  if(nativeHost?.available()){
    const h=nativeHost
    return {foreground:()=>h.foreground(), createStream:t=>h.createStream(t),captureUser:c=>h.captureUser(c),
      captureDisplay:h.captureDisplay&&(()=>h.captureDisplay!()),release:(s,owned)=>h.release?.(s,owned),
      onExit:(close,mode)=>h.onBackground(()=>{if(mode!=='screen')close()})}
  }
  if(globalThis.isSecureContext!==true||typeof RTCPeerConnection!=='function'||typeof MediaStream!=='function')return
  const devices=globalThis.navigator?.mediaDevices
  return {
    foreground:()=>typeof document==='undefined'||document.visibilityState!=='hidden',
    createStream:t=>new MediaStream(t),
    captureUser:typeof devices?.getUserMedia==='function'?c=>devices.getUserMedia(c):undefined,
    captureDisplay:typeof devices?.getDisplayMedia==='function'?()=>devices.getDisplayMedia({audio:false,video:true}):undefined,
    onExit:close=>{window.addEventListener('pagehide',close);return ()=>window.removeEventListener('pagehide',close)}
  }
}
/** 仅查询宿主，不触发本地设备、权限或网络。例：nearby.getCallCapabilities().shareScreen。 */
export function getCallCapabilities(){
  try{const h=hostFor();return {audioVideo:!!h?.captureUser,shareScreen:!!h?.captureDisplay,viewScreen:!!h}}
  catch{return {audioVideo:false,shareScreen:false,viewScreen:false}}
}
const fail=<T>(reason:Reason)=>capabilityFailure<T>('nearby.call','peer',reason,{
  unsupported:'本机没有此通话或系统共享接口。屏幕分享不会改用录屏、截图或远控。',
  permission_denied:'未获得参与者或系统对本次操作的授权。',
  unavailable:'当前页面、设备或所选网络不可用，未自动改用中转。',
  cancelled:'通话已停止或选择已取消。',
  execution_failed:'本次通话的模式、轨道或连接无效。'
}[reason])
const ok=():Result<void>=>({ok:true,value:undefined})
function captureFailure(cause:unknown):Reason {
  const name=(cause as {name?:string}|null)?.name
  if(name==='NotAllowedError'||name==='SecurityError')return 'permission_denied'
  if(name==='AbortError')return 'cancelled'
  if(name==='NotFoundError'||name==='NotReadableError'||name==='InvalidStateError')return 'unavailable'
  return 'execution_failed'
}

/** 双方确认同一种用途与配对码后建立通话；本函数绝不会启动相机、麦克风或屏幕捕获。 */
export async function call(options:NearbyCallOptions):Promise<Result<NearbyCall>> {
  if(!options||!['audio','video','screen'].includes(options.mode))return fail('execution_failed')
  if(typeof options.confirm!=='function'||typeof options.exchange!=='function')return fail('permission_denied')
  if(options.signal?.aborted)return fail('cancelled')
  let host:Host|undefined
  try{host=hostFor()}catch{return fail('unsupported')}
  const mode=options.mode,caller=options.invite===undefined,viewer=mode==='screen'&&!caller
  if(!host||(!viewer&&!(mode==='screen'?host.captureDisplay:host.captureUser)))return fail('unsupported')
  if(typeof AbortController!=='function')return fail('unsupported')
  const kinds=callKinds(mode),role=caller?'caller':'guest',control=new AbortController()
  let state:State='ready',closed=false,pc:RTCPeerConnection|undefined,peer:NearbyChat|undefined
  let owned:MediaStream|undefined,remote:MediaStream|null=null,off:undefined|(()=>void),done!:()=>void
  const negotiated=new Map<string,RTCRtpTransceiver>()
  const ended=new Promise<void>(resolve=>{done=resolve})
  function release(stream:MediaStream,local:boolean){
    if(local)for(const track of stream.getTracks()){try{track.stop()}catch{/* 尽量释放其余轨道。 */}}
    try{host?.release?.(stream,local)}catch{/* 剩余释放不依赖原生回调。 */}
  }
  function stop(){
    if(closed)return
    closed=true;state='closed';control.abort()
    options.signal?.removeEventListener('abort',stop);try{off?.()}catch{}
    if(owned){release(owned,true);owned=undefined}
    if(remote){release(remote,false);remote=null}
    try{peer?.close()}catch{};try{pc?.close()}catch{}
    done()
  }
  options.signal?.addEventListener('abort',stop,{once:true})
  try {
    off=host.onExit?.(stop,viewer?'video':mode)
    if(closed){off?.();return fail('cancelled')}
    const paired=await connectPeer({invite:options.invite,exchange:options.exchange,timeoutMs:options.timeoutMs,signal:control.signal,
      confirm:({code},signal)=>options.confirm(Object.freeze({code,mode,role}),signal),onClose:stop},{
      mode,prepare(connection,offering){
        pc=connection
        connection.addEventListener('iceconnectionstatechange',()=>{
          if(['disconnected','failed','closed'].includes(connection.iceConnectionState))stop()
        })
        const direction=mode==='screen'?(offering?'sendonly':'recvonly'):'sendrecv'
        if(offering)for(const kind of kinds)negotiated.set(kind,connection.addTransceiver(kind,{direction}))
        else {
          const transceivers=connection.getTransceivers()
          if(transceivers.length!==kinds.length)throw Error('unexpected tracks')
          for(const kind of kinds){
            const t=transceivers.find(x=>x.receiver.track?.kind===kind)
            if(!t)throw Error('missing track')
            t.direction=direction;negotiated.set(kind,t)
          }
        }
      }
    })
    if(!paired.ok){stop();return paired}
    peer=paired.value
    if(closed||!pc){peer.close();stop();return fail('cancelled')}
    if(mode!=='screen'||viewer){
      const tracks=pc.getReceivers().map(r=>r.track)
      if(tracks.length!==kinds.length||kinds.some(k=>!tracks.some(t=>t?.kind===k))){stop();return fail('execution_failed')}
      remote=host.createStream(tracks)
    }
  }catch{stop();return fail('execution_failed')}
  async function publish():Promise<Result<void>>{
    try{
      if(!host!.foreground()){state='ready';return fail('unavailable')}
      // 在本次点击的同步调用栈打开系统选择器，不把 transient activation 跨到配对交互之前。
      const stream=await(mode==='screen'?host!.captureDisplay!():host!.captureUser!({audio:true,video:mode==='video'}))
      if(closed){release(stream,true);return fail('cancelled')}
      owned=stream
      const tracks=stream.getTracks()
      if(tracks.length!==kinds.length||kinds.some(k=>!tracks.some(t=>t.kind===k&&t.readyState==='live'))){
        stop();return fail('permission_denied') // 某些原生端只给部分轨道，不能伪报完整通话。
      }
      for(const t of tracks)t.addEventListener('ended',stop,{once:true})
      if(tracks.some(t=>t.readyState!=='live')){stop();return fail('unavailable')}
      for(const t of tracks){
        if(closed)return fail('cancelled')
        // 单向发送时不依赖接收轨道；沿用协商该媒体类型时保留的收发器。
        const transceiver=negotiated.get(t.kind)
        if(!transceiver){stop();return fail('execution_failed')}
        await transceiver.sender.replaceTrack(t)
        if(closed)return fail('cancelled')
        // 某些 RN 版本捕获底层 replaceTrack 异常；必须验证 sender 实际接受了该轨道。
        if(transceiver.sender.track?.id!==t.id){stop();return fail('execution_failed')}
      }
      state='sending';return ok()
    }catch(cause){
      if(closed)return fail('cancelled')
      if(owned)stop();else state='ready'
      return fail(captureFailure(cause))
    }
  }
  function start():Promise<Result<void>>{
    if(closed)return Promise.resolve(fail('cancelled'))
    if(viewer){state='viewing';return Promise.resolve(ok())} // 接收端绝不打开屏幕选择器或相机。
    if(state!=='ready')return Promise.resolve(state==='sending'?ok():fail('unavailable'))
    state='starting'
    return Promise.race([publish(),ended.then(()=>fail<void>('cancelled'))])
  }
  return {ok:true,value:Object.freeze({mode,role,get state(){return state},remoteStream:remote,start,stop,ended})}
}
