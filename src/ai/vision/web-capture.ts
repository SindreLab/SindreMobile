import { capabilityFailure, type Result } from '../../platform/capability.ts'

export interface TrackingSession {
  stop(): void
  finished: Promise<void>
  readonly frames: number
}
export interface TrackingOptions {
  /** 已获授权且正在播放的 video 可直接复用；不接管调用方的摄像头。 */
  video?: HTMLVideoElement
  /** 接收本会话摄像头预览的空 video 元素，退出时由会话解绑。 */
  preview?: HTMLVideoElement
  signal?: AbortSignal
  maxFps?: number
  facingMode?: 'user' | 'environment'
  onError?: (message: string) => void
}
let ownsCamera = false

/** 等待处理结束才订阅下一帧；停止/离开页面时释放本会话申请的摄像头，不能关闭外部 video。 */
export async function trackWebSource<O>(name: string, warmup: () => Promise<Result<void>>,
  run: (v: HTMLVideoElement, ms: number) => Promise<Result<O>>, release: () => Promise<unknown>,
  onResult: (out: O) => void, opts: TrackingOptions = {}): Promise<Result<TrackingSession>> {
  const {maxFps = 12, signal} = opts
  const fail = (reason:'cancelled'|'unsupported'|'unavailable'|'permission_denied'|'execution_failed', msg:string) =>
    capabilityFailure<TrackingSession>(name,'H5',reason,msg)
  if (typeof document === 'undefined' || typeof requestAnimationFrame !== 'function') return fail('unsupported','当前无浏览器视频帧入口。')
  if (!Number.isFinite(maxFps) || maxFps < 1 || maxFps > 60) return fail('unavailable','跟踪帧率必须在 1–60 之间。')
  if (signal?.aborted || document.visibilityState === 'hidden') return fail('cancelled','页面不可见或请求已取消。')
  if (!opts.video && (!navigator.mediaDevices?.getUserMedia || !globalThis.isSecureContext))
    return fail('unsupported','需要 HTTPS 或 localhost 摄像头入口。')
  if (!opts.video && opts.preview?.srcObject) return fail('unavailable','预览元素已有视频流。')
  if (!opts.video && ownsCamera) return fail('unavailable','已有跟踪会话占用摄像头，可传入已授权的 video 复用。')
  const owns = !opts.video
  if (owns) ownsCamera=true
  const video=opts.video ?? opts.preview ?? document.createElement('video')
  let stream: MediaStream | undefined, stopped=false, pending=false, frames=0, token=0, vfc=false
  let readyResolve!:()=>void
  const stoppedNow=new Promise<never>((_,reject)=>{readyResolve=()=>reject(new Error('stopped'))})
  void stoppedNow.catch(()=>{})
  let done!:()=>void
  const finished=new Promise<void>(r=>{done=r})
  const releaseModel=()=>{void Promise.resolve().then(release).catch(()=>{}).finally(done)}
  const hidden=()=>{if(document.visibilityState==='hidden')stop()}
  const stoppedTracks=()=>stop()
  function stop() {
    if(stopped)return
    stopped=true;readyResolve()
    signal?.removeEventListener('abort',stop)
    document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',stop)
    video.removeEventListener('ended',stoppedTracks)
    if(token){if(vfc)video.cancelVideoFrameCallback(token);else cancelAnimationFrame(token)}
    if(stream){for(const t of stream.getTracks()){t.removeEventListener('ended',stoppedTracks);t.stop()}}
    if(owns){video.pause();video.srcObject=null;ownsCamera=false}
    // createAI drains outstanding native/WASM work before closing; stop is idempotent.
    releaseModel()
  }
  signal?.addEventListener('abort',stop,{once:true});document.addEventListener('visibilitychange',hidden)
  window.addEventListener('pagehide',stop,{once:true});video.addEventListener('ended',stoppedTracks,{once:true})
  let last=-Infinity, lastVideoTime=-1
  const schedule=()=>{
    if(stopped)return
    vfc=typeof video.requestVideoFrameCallback==='function'
    token=vfc? video.requestVideoFrameCallback((time)=>{void tick(time)}): requestAnimationFrame(time=>{void tick(time)})
  }
  async function tick(ts:number){
    token=0
    if(stopped)return
    if(pending || video.readyState<2 || video.currentTime===lastVideoTime || ts-last<1000/maxFps){schedule();return}
    pending=true;lastVideoTime=video.currentTime;last=ts
    try {
      const res=await run(video,ts)
      if(!stopped){if(!res.ok)throw Error('inference');frames++;onResult(res.value)}
    }catch{if(!stopped){stop();opts.onError?.('实时识别已停止，未上传画面。')}}
    finally{pending=false;schedule()}
  }
  try {
    const warm=await Promise.race([warmup(),stoppedNow])
    if(!warm.ok){stop();return warm}
    if(owns){
      const opened=navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:opts.facingMode??'user'}})
        .then(s=>{if(stopped){s.getTracks().forEach(t=>t.stop());throw Error('stopped')}return s})
      stream=await Promise.race([opened,stoppedNow])
      if(stopped){stream.getTracks().forEach(t=>t.stop());return fail('cancelled','已取消。')}
      stream.getTracks().forEach(t=>t.addEventListener('ended',stoppedTracks,{once:true}))
      video.muted=true;video.playsInline=true;video.srcObject=stream
      await Promise.race([video.play(),stoppedNow])
    }
    if(stopped)return fail('cancelled','跟踪已取消。')
    schedule()
    return {ok:true,value:{stop,finished,get frames(){return frames}}}
  } catch(e) {
    const cancelled=stopped;stop()
    return cancelled?fail('cancelled','跟踪已取消。'):(e instanceof DOMException && e.name==='NotAllowedError')?
      fail('permission_denied','没有获得摄像头权限。'):fail('unavailable','无法使用当前摄像头、视频或模型。')
  }
}
