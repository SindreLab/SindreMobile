import { capabilityFailure, type Result } from '../../platform/capability.ts'

export type VideoPlayback = { src:string; title:string; ended():void; failed():void; cancel():void }
export type PlaybackHost=(request:VideoPlayback)=>void|(()=>void)
const hosts=new Set<{open:PlaybackHost}>()
let playing:VideoPlayback|undefined
let playingOwner:{open:PlaybackHost}|undefined
/** 一个可见播放器宿主，有明确结束/失败/取消及卸载事件。 */
export function setVideoPlaybackHost(open:PlaybackHost){
  const host={open};hosts.add(host)
  return()=>{if(hosts.has(host) && playingOwner===host)playing?.cancel();hosts.delete(host)}
}
const fail=(reason:'unsupported'|'unavailable'|'execution_failed'|'cancelled',message:string)=>
  capabilityFailure<void>('video.play','media',reason,message)

/** H5 默认使用浏览器可见原生视频控件，不下载/转码，不在导入时载入素材。 */
function browser(request:VideoPlayback) {
  const panel=document.createElement('dialog')
  if(typeof panel.showModal!=='function')throw new Error('dialog unavailable')
  panel.setAttribute('aria-label',request.title)
  Object.assign(panel.style,{border:'1px solid var(--sm-line, #d4d9df)',borderRadius:'12px',padding:'16px',width:'min(92vw, 680px)',maxWidth:'100%',background:'var(--sm-paper, #fff)',color:'var(--sm-ink,#192331)',boxSizing:'border-box'})
  const head=document.createElement('div'), text=document.createElement('strong'), close=document.createElement('button')
  Object.assign(head.style,{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'12px',marginBottom:'10px'})
  text.textContent=request.title;close.textContent='关闭'
  Object.assign(close.style,{border:'1px solid var(--sm-line,#d4d9df)',background:'var(--sm-field,#f3f5f8)',color:'inherit',font:'inherit',padding:'8px 16px',minHeight:'44px',borderRadius:'8px'})
  close.addEventListener('click',request.cancel);head.append(text,close)
  const video=document.createElement('video');video.controls=true;video.playsInline=true;video.preload='metadata'
  Object.assign(video.style,{display:'block',width:'100%',maxHeight:'70vh',background:'#101216',borderRadius:'6px'})
  video.setAttribute('aria-label',request.title)
  video.onended=request.ended;video.onerror=request.failed;panel.addEventListener('cancel',request.cancel)
  const hide=()=>{if(document.visibilityState==='hidden')request.cancel()}
  window.addEventListener('pagehide',request.cancel);document.addEventListener('visibilitychange',hide)
  panel.append(head,video);document.body.append(panel)
  function destroy(){
    video.onended=null;video.onerror=null;video.pause();video.removeAttribute('src');video.load()
    window.removeEventListener('pagehide',request.cancel);document.removeEventListener('visibilitychange',hide)
    panel.remove()
  }
  try {
    panel.showModal();video.src=request.src
    // 用户直接触发时播放；策略阻止自动播放仍保留标准播放控件。
    void video.play().catch(()=>{})
  } catch(error){destroy();throw error}
  return destroy
}
/** 打开可见播放界面；播放自然结束才返回成功，关闭或中断返回 cancelled。 */
export function playVideo(src:string,options:{title?:string;signal?:AbortSignal}={}):Promise<Result<void>>{
  if(options.signal?.aborted)return Promise.resolve(fail('cancelled','播放已取消。'))
  if(playing||typeof src!=='string'||!src.trim()||src.length>8192||/[\0\r\n]/.test(src)||
    /^(?:javascript|data|vbscript):/i.test(src))return Promise.resolve(fail('unavailable','请提供有效的视频地址，或先关闭当前播放器。'))
  const owner=[...hosts].at(-1)
  const open=owner?.open??(typeof document!=='undefined'&&typeof HTMLVideoElement==='function'?browser:undefined)
  if(!open)return Promise.resolve(fail('unsupported','请先挂载可见的视频播放宿主。'))
  return new Promise(resolve=>{
    let cleanup:(()=>void)|void, finished=false
    const settle=(result:Result<void>)=>{
      if(finished)return;finished=true
      if(playing===request){playing=undefined;playingOwner=undefined}
      options.signal?.removeEventListener('abort',request.cancel)
      try{cleanup?.()}catch{/* 媒体宿主已关闭 */}
      resolve(result)
    }
    const request:VideoPlayback={src,title:options.title??'视频播放',ended:()=>settle({ok:true,value:undefined}),
      failed:()=>settle(fail('execution_failed','无法播放该视频，请检查格式或地址。')),
      cancel:()=>settle(fail('cancelled','播放已取消。'))}
    playing=request;playingOwner=owner;options.signal?.addEventListener('abort',request.cancel,{once:true})
    try {cleanup=open(request);if(finished)cleanup?.();if(options.signal?.aborted)request.cancel()}
    catch{request.failed()}
  })
}
export function stopVideo(){playing?.cancel()}
