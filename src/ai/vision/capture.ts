import { capabilityFailure, type Result } from '../../platform/capability.ts'

/** 单次识别时创建可见取景器；只有用户点击“识别这一帧”才返回图像，不录音、不保存。 */
export function captureImage(options:{signal?:AbortSignal;facingMode?:'user'|'environment'}={}):Promise<Result<HTMLCanvasElement>>{
  const failed=(r:'unsupported'|'permission_denied'|'unavailable'|'cancelled',m:string)=>capabilityFailure<HTMLCanvasElement>('vision.capture','H5',r,m)
  if(typeof document==='undefined'||!navigator.mediaDevices?.getUserMedia||!globalThis.isSecureContext)
    return Promise.resolve(failed('unsupported','当前平台没有安全摄像头取景入口。'))
  if(options.signal?.aborted||document.visibilityState==='hidden')return Promise.resolve(failed('cancelled','页面不可见或已取消。'))
  const dialog=document.createElement('dialog'); if(typeof dialog.showModal!=='function')return Promise.resolve(failed('unsupported','宿主不支持取景对话框。'))
  if(document.querySelector('[data-sindre-vision-capture]'))return Promise.resolve(failed('unavailable','已有取景窗口。'))
  const title=document.createElement('h2'),notice=document.createElement('p'),video=document.createElement('video'),
    done=document.createElement('button'),cancel=document.createElement('button'),actions=document.createElement('div')
  dialog.dataset.sindreVisionCapture='';dialog.setAttribute('aria-label','本机图像识别')
  dialog.style.cssText='box-sizing:border-box;width:min(92vw,400px);border:1px solid var(--sm-line,#b7b9b7);border-radius:14px;padding:16px;color:var(--sm-ink,#202724);background:var(--sm-paper,#fbfbf8);font:inherit'
  title.textContent='识别这一帧';title.style.cssText='margin:0;font:600 1.15rem/1.4 system-ui'
  notice.textContent='图像仅在本机处理。';notice.style.cssText='margin:5px 0 12px;color:var(--sm-muted,#54625c);font-size:.9rem'
  video.playsInline=true;video.muted=true;video.style.cssText='background:#202724;width:100%;height:auto;min-height:120px;border-radius:8px'
  done.textContent='识别这一帧';done.disabled=true;cancel.textContent='取消'
  actions.style.cssText='display:flex;gap:8px;justify-content:flex-end;margin-top:12px'
  for(const b of [done,cancel]){b.type='button';b.style.cssText='min-height:44px;min-width:72px;border:1px solid var(--sm-control-line,#9da9a4);border-radius:8px;font:inherit;cursor:pointer'}
  done.style.background='var(--sm-accent,#245846)';done.style.color='var(--sm-on-accent,#fff)'
  actions.append(cancel,done);dialog.append(title,notice,video,actions);document.body.append(dialog)
  return new Promise(resolve=>{
    let stream:MediaStream|undefined,closed=false
    const finish=(res:Result<HTMLCanvasElement>)=>{
      if(closed)return;closed=true
      options.signal?.removeEventListener('abort',abort);window.removeEventListener('pagehide',abort);document.removeEventListener('visibilitychange',hidden)
      stream?.getTracks().forEach(t=>t.stop());video.pause();video.srcObject=null
      if(dialog.open)dialog.close();dialog.remove();resolve(res)
    }
    const abort=()=>finish(failed('cancelled','取景已取消。'))
    const hidden=()=>{if(document.visibilityState==='hidden')abort()}
    dialog.oncancel=e=>{e.preventDefault();abort()};dialog.onclose=abort;cancel.onclick=abort
    options.signal?.addEventListener('abort',abort,{once:true});window.addEventListener('pagehide',abort,{once:true});document.addEventListener('visibilitychange',hidden)
    done.onclick=()=>{
      try{if(!video.videoWidth||!video.videoHeight)return;const canvas=document.createElement('canvas')
        const ratio=Math.min(1,2048/Math.max(video.videoWidth,video.videoHeight));canvas.width=Math.max(1,Math.round(video.videoWidth*ratio));canvas.height=Math.max(1,Math.round(video.videoHeight*ratio))
        const ctx=canvas.getContext('2d');if(!ctx)throw Error('canvas');ctx.drawImage(video,0,0,canvas.width,canvas.height);finish({ok:true,value:canvas})
      }catch{finish(failed('unavailable','无法读取当前画面。'))}}
    try{dialog.showModal();cancel.focus()}catch{finish(failed('unavailable','取景窗口未能打开。'));return}
    navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:options.facingMode??'environment'}}).then(async s=>{
      if(closed){s.getTracks().forEach(t=>t.stop());return}stream=s
      s.getTracks().forEach(t=>t.addEventListener('ended',abort,{once:true}));video.srcObject=s;await video.play()
      if(!closed)done.disabled=false
    }).catch(e=>{if(!closed)finish(e?.name==='NotAllowedError'?failed('permission_denied','未获得摄像头权限。'):failed('unavailable','摄像头不可用。'))})
  })
}
