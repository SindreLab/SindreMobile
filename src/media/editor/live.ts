import {capabilityFailure,type Result} from '../../platform/capability.ts'
import {mediaReason} from '../audio/session.ts'
import {check,MediaError,outputFile,type MediaFile} from './common.ts'

type Frame = {width:number;height:number;rgba:Uint8Array;timeMs:number}
type Outcome = (file:MediaFile|Error)=>void
type Options = {
  /** 不传 onFrame 时只预览，不读回或复制像素；最多保持一个异步回调在处理。 */
  onFrame?:(frame:Frame)=>void|Promise<void>;maxFps?:number;signal?:AbortSignal
}
type Driver = {platform:string;close():void;
  begin?(seconds:number,done:Outcome):{stop():void;cancel():void}}
export type LiveSession = {stop():void;readonly closed:boolean;record(seconds?:number):Promise<Result<MediaFile>>;stopRecording():void}
function fail<T>(name:string,platform:string,error:unknown):Result<T>{
  const reason=error instanceof MediaError?error.reason:mediaReason(error)
  return capabilityFailure(name,platform,reason,reason==='cancelled'?'实时任务已取消。':reason==='permission_denied'?'相机权限被拒绝。':reason==='unsupported'?'当前宿主不支持此实时能力。':'实时媒体未能完成，请检查相机状态。')
}
type Start=(emit:(f:()=>Frame)=>void,ended:()=>void)=>Promise<Driver>
async function open(platform:string,options:Options,start:Start):Promise<Result<LiveSession>>{
  const fps=options.maxFps??8
  if(!Number.isInteger(fps)||fps<1||fps>30)return fail('media.live',platform,new MediaError('unavailable','帧率应为 1–30。'))
  let driver:Driver|undefined,closed=false,busy=false,last=-Infinity,active:{stop():void;cancel():void}|undefined
  let finishCancel:(()=>void)|undefined, abortOpen:(()=>void)|undefined
  const stop=()=>{if(closed)return;closed=true;options.signal?.removeEventListener('abort',stop)
    try{finishCancel?.();active?.cancel()}finally{active=undefined;try{driver?.close()}finally{abortOpen?.()}}}
  const emit=(factory:()=>Frame)=>{const now=Date.now()
    if(closed||busy||!options.onFrame||now-last<1000/fps)return
    last=now;busy=true;try{const f=factory();Promise.resolve(options.onFrame(f)).catch(()=>{}).finally(()=>{busy=false})}catch{busy=false}}
  try{
    check(options.signal);options.signal?.addEventListener('abort',stop,{once:true})
    // 系统权限提示可能长期无应答：页面退出立即解除等待，迟到的轨道仍会被关闭。
    const cancelled=new Promise<never>((_,reject)=>{abortOpen=()=>reject(new MediaError('cancelled','已取消'))})
    const pending=start(emit,stop).then(d=>{if(closed)d.close();return d})
    driver=await Promise.race([pending,cancelled]);abortOpen=undefined
    if(closed)throw new MediaError('cancelled','已取消')
    return {ok:true,value:{
      stop,get closed(){return closed},
      record(seconds=10){
        if(closed)return Promise.resolve(fail('media.live.record',platform,new MediaError('cancelled','已停止')))
        if(!driver?.begin)return Promise.resolve(fail('media.live.record',platform,new MediaError('unsupported','不支持录制')))
        if(active||!Number.isInteger(seconds)||seconds<1||seconds>60)return Promise.resolve(fail('media.live.record',platform,new MediaError('unavailable','相机忙或时长无效')))
        const current=driver
        return new Promise(resolve=>{
          let finished=false,timer:ReturnType<typeof setTimeout>|undefined
          const finish:Outcome=out=>{if(finished){if(!(out instanceof Error))void out.release().catch(()=>{});return}
            finished=true;if(timer)clearTimeout(timer);active=undefined;finishCancel=undefined
            resolve(out instanceof Error?fail('media.live.record',platform,out):{ok:true,value:out})}
          finishCancel=()=>{const h=active;finish(new MediaError('cancelled','录制已取消'));try{h?.cancel()}catch{/* 已结束 */}}
          try{const op=current.begin!(seconds,finish);if(!finished){active=op;timer=setTimeout(()=>{
            const h=active;finish(new MediaError('unavailable','录制没有正常结束'));try{h?.cancel()}catch{/*已结束*/}
          },(seconds+10)*1000)}}
          catch(e){finish(e instanceof Error?e:new Error('capture'))}
        })
      },
      stopRecording(){active?.stop()}
    }}
  }catch(e){stop();return fail('media.live',platform,e)}
}
/** 浏览器：在用户点击后将摄像头绑定到已挂载的可见 video；默认不打开麦克风。 */
export function openWebCamera(preview:HTMLVideoElement,options:Options&{audio?:boolean;facingMode?:'user'|'environment'}={}){
  return open('web',options,async (emit,ended)=>{
    if(typeof navigator==='undefined'||!navigator.mediaDevices?.getUserMedia)throw new MediaError('unsupported','相机不可用')
    if(document.hidden||!preview?.isConnected||preview.srcObject||preview.hidden||preview.getBoundingClientRect().width<=0||preview.getBoundingClientRect().height<=0||getComputedStyle(preview).visibility==='hidden')throw new MediaError('unavailable','需要可见且空闲的预览窗口')
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:options.facingMode??'environment'}},audio:options.audio===true})
    let timer:ReturnType<typeof setInterval>|undefined, disposed=false
    const onEnd=()=>{release();ended()}
    const onHide=()=>{if(document.hidden)onEnd()}
    const release=()=>{if(disposed)return;disposed=true;if(timer)clearInterval(timer);document.removeEventListener('visibilitychange',onHide)
      window.removeEventListener('pagehide',onEnd);for(const t of stream.getTracks()){t.removeEventListener('ended',onEnd);t.stop()}if(preview.srcObject===stream){preview.pause();preview.srcObject=null}}
    try{
      check(options.signal);if(!preview.isConnected||document.hidden)throw new MediaError('cancelled','预览已关闭')
      for(const track of stream.getTracks())track.addEventListener('ended',onEnd,{once:true})
      document.addEventListener('visibilitychange',onHide);window.addEventListener('pagehide',onEnd,{once:true})
      preview.muted=true;preview.playsInline=true;preview.srcObject=stream;await preview.play();check(options.signal)
      if(options.onFrame){
        const canvas=document.createElement('canvas'),cx=canvas.getContext('2d',{willReadFrequently:true})
        if(!cx)throw new MediaError('unsupported','无法取得帧')
        timer=setInterval(()=>{if(preview.videoWidth && preview.videoHeight)emit(()=>{
          const ratio=Math.min(1,640/Math.max(preview.videoWidth,preview.videoHeight)),w=Math.max(1,Math.round(preview.videoWidth*ratio)),h=Math.max(1,Math.round(preview.videoHeight*ratio))
          if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}cx.drawImage(preview,0,0,w,h)
          const pixels=cx.getImageData(0,0,w,h).data
          return {width:w,height:h,rgba:new Uint8Array(pixels.buffer,pixels.byteOffset,pixels.byteLength),timeMs:Date.now()}
        })},Math.max(16,Math.floor(1000/(options.maxFps??8))))
      }
      return {platform:'web',close:release,...(typeof MediaRecorder==='function' && {begin:(seconds:number,done:Outcome)=>{
        const recorder=new MediaRecorder(stream),chunks:Blob[]=[];let dropped=false,size=0
        recorder.ondataavailable=e=>{if(e.data.size){size+=e.data.size;if(size>128*1024*1024){dropped=true;if(recorder.state!=='inactive')recorder.stop();return}chunks.push(e.data)}}
        const stop=()=>{if(recorder.state!=='inactive')recorder.stop()}
        let id:ReturnType<typeof setTimeout>|undefined;const clear=()=>{if(id)clearTimeout(id)}
        recorder.onerror=()=>{clear();dropped=true;done(new Error('recorder'))}
        recorder.onstop=()=>{clear();if(dropped||!size||!chunks.length){done(new Error('recording not retained'));return}
          const b=new Blob(chunks,{type:recorder.mimeType||chunks[0].type}),uri=URL.createObjectURL(b)
          done(outputFile(uri,()=>URL.revokeObjectURL(uri),b))}
        recorder.start(250);id=setTimeout(stop,seconds*1000);return {stop,cancel:()=>{dropped=true;stop()}}
      }})}
    }catch(e){release();throw e}
  })
}
type Callbacks={success?:(r:object)=>void;fail?:(r:object)=>void}
type WxLive={onCameraFrame?(cb:(f:{width:number;height:number;data:ArrayBuffer})=>void):{start(options:Callbacks):void;stop(options?:Callbacks):void};
  startRecord?(options:Callbacks&{timeoutCallback:(r:{tempVideoPath:string})=>void}):void;
  stopRecord?(options:{success:(r:{tempVideoPath:string})=>void;fail:()=>void}):void}
type ExpoLive={resumePreview():Promise<void>;pausePreview():Promise<void>;recordAsync?(o:{maxDuration:number;maxFileSize:number}):Promise<{uri:string}|undefined>;stopRecording?():void}
/** 已获微信相机权限且 camera 设置了 frame-size；关闭会通知宿主卸载组件，释放摄像头。 */
export function openWeChatCamera(context:WxLive,unmount:()=>void,options:Options={}){
  return open('weapp',options,async(emit)=>{
    if(!context||typeof unmount!=='function')throw new MediaError('unsupported','小程序相机上下文不可用')
    if(options.onFrame&&typeof context.onCameraFrame!=='function')throw new MediaError('unsupported','当前微信宿主不支持相机帧')
    let listener:ReturnType<NonNullable<WxLive['onCameraFrame']>>|undefined,disposed=false
    const close=()=>{if(disposed)return;disposed=true;try{listener?.stop()}finally{unmount()}}
    try{if(options.onFrame){
      listener=context.onCameraFrame!(f=>emit(()=>{
      if(!Number.isSafeInteger(f.width)||!Number.isSafeInteger(f.height)||f.width<1||f.height<1||f.width*f.height>16777216||f.data.byteLength!==f.width*f.height*4)throw new Error('frame')
      return {width:f.width,height:f.height,rgba:new Uint8Array(f.data.slice(0)),timeMs:Date.now()}}))
      await new Promise<void>((resolve,reject)=>{const onAbort=()=>reject(new MediaError('cancelled','已取消'));if(options.signal?.aborted)return onAbort()
        options.signal?.addEventListener('abort',onAbort,{once:true})
        const done=()=>options.signal?.removeEventListener('abort',onAbort)
        try{listener!.start({success:()=>{done();resolve()},fail:e=>{done();reject(e)}})}catch(e){done();reject(e)}})}
      return {platform:'weapp',close,...(typeof context.startRecord==='function' && typeof context.stopRecord==='function' && {begin:(seconds:number,done:Outcome)=>{
        let started=false,requested=false,ending=false,dropped=false,finished=false
        let timer:ReturnType<typeof setTimeout>|undefined
        const complete=(out?:{tempVideoPath:string})=>{if(finished)return;finished=true;if(timer)clearTimeout(timer)
          if(dropped||!out?.tempVideoPath)done(new MediaError(dropped?'cancelled':'execution_failed','微信未返回录像'))
          else done(outputFile(out.tempVideoPath))}
        const stop=()=>{requested=true;if(started&&!ending&&!finished){ending=true;context.stopRecord!({success:complete,fail:()=>complete()})}}
        context.startRecord!({success:()=>{started=true;if(requested)stop();else if(!finished)timer=setTimeout(stop,seconds*1000)},fail:()=>complete(),timeoutCallback:complete})
        return {stop,cancel:()=>{dropped=true;stop()}}
      }})}
    }catch(e){close();throw e}
  })
}
/** Expo CameraView 的 onCameraReady 之后绑定；有原生预览与录制，没有伪造的 JS 逐帧能力。 */
export function openExpoCamera(view:ExpoLive,unmount:()=>void,options:Options&{releaseFile?:(uri:string)=>void|Promise<void>}={}){
  return open('native',options,async()=>{
    if(typeof unmount!=='function'||typeof view?.resumePreview!=='function'||typeof view.pausePreview!=='function')
      throw new MediaError('unsupported','当前宿主没有可绑定的 Expo 预览')
    if(options.onFrame)throw new MediaError('unsupported','当前 Expo 预览不提供通用 JS 逐帧数据')
    let disposed=false
    // 宿主授权并挂好后才传入。在启动期间离页要立即卸载；拒绝或迟到事件不能留下相机。
    const close=()=>{if(disposed)return;disposed=true;options.signal?.removeEventListener('abort',close)
      try{void Promise.resolve(view.pausePreview()).catch(()=>{})}finally{unmount()}}
    try{
      options.signal?.addEventListener('abort',close,{once:true})
      await view.resumePreview();check(options.signal)
    }catch(error){close();throw error}
    return {platform:'native',close,
      ...(typeof view.recordAsync==='function' && typeof view.stopRecording==='function' && {begin:(seconds:number,done:Outcome)=>{let dropped=false;const stop=()=>{try{view.stopRecording!()}catch{/* 已结束 */}}
        void view.recordAsync!({maxDuration:seconds,maxFileSize:128*1024*1024}).then(r=>{
          if(!r?.uri)done(new MediaError('cancelled','录制已取消'));else {
            const uri=r.uri,clip=outputFile(uri,()=>options.releaseFile?.(uri))
            if(dropped){void clip.release().catch(()=>{});done(new MediaError('cancelled','录制已取消'))}else done(clip)
          }
        },e=>done(e instanceof Error?e:new Error('capture')))
        return {stop,cancel(){dropped=true;stop()}}
      }})}
  })
}
