import { check, localUri, MediaError, outputFile, type Driver, type Task } from './common.ts'
type WxResult = {tempFilePath:string}
type Call = {src?:string;quality?:'low'|'medium'|'high';filePath?:string;success:(r:WxResult)=>void;fail:(e:{errMsg?:string})=>void}
type Frame = {width:number;height:number;data:ArrayBuffer}
type Decoder = {start(o:{source:string;mode:1;abortAudio:true}):void|Promise<void>;seek(ms:number):void|Promise<void>;
 getFrameData():Frame|null|Promise<Frame|null>;stop():void|Promise<void>;remove():void|Promise<void>}
export type WeChatMedia = {compressVideo?:(o:Call)=>void;openVideoEditor?:(o:Call)=>void; createVideoDecoder?:()=>Decoder}
function missing():never {throw new MediaError('unsupported','微信当前未提供此能力；精确时间或区域编辑请使用支持的平台，或显式打开系统编辑器。')}
function wxFile(call: (o:Call)=>void, opt: Omit<Call,'success'|'fail'>, task:Task) {
  return new Promise<ReturnType<typeof outputFile>>((resolve,reject)=>{
    let done=false
    const finish=(f:()=>void)=>{if(done)return;done=true;task.signal?.removeEventListener('abort',abort);f()}
    const abort=()=>finish(()=>reject(new MediaError('cancelled','已取消；微信可能仍在清理临时任务。')))
    if(task.signal?.aborted) {abort();return}
    task.signal?.addEventListener('abort',abort,{once:true})
    try { call({...opt,success:r=>finish(()=>{if(!r?.tempFilePath || r.tempFilePath===opt.src || r.tempFilePath===opt.filePath) reject(new MediaError('execution_failed','未生成独立的临时文件。')); else resolve(outputFile(r.tempFilePath))}),
      fail:e=>finish(()=>reject(new MediaError(/cancel/i.test(e?.errMsg??'')?'cancelled':'execution_failed','微信未完成媒体操作。')))}) }
    catch(e){finish(()=>reject(e))}
  })
}
/** 使用微信本地官方 API；临时文件由微信回收，原文件不修改。 */
export function wechatMedia(wx: WeChatMedia): Driver {
  return {platform:'weapp',
    async edit(source,e,task) {
      const src=localUri(source,true)
      if(!wx.compressVideo || e.range || e.crop || e.mute || !e.quality) missing()
      return wxFile(wx.compressVideo.bind(wx),{src,quality:e.quality},task)
    },
    async interactive(source,task) {
      const filePath=localUri(source,true)
      if(!wx.openVideoEditor) missing()
      return wxFile(wx.openVideoEditor.bind(wx),{filePath},task)
    },
    async frame(source,ms,task) {
      const src=localUri(source,true)
      if(!wx.createVideoDecoder) missing()
      const d=wx.createVideoDecoder()
      const deadline=Date.now()+8000
      let started=false
      try {
        await d.start({source:src,mode:1,abortAudio:true}); started=true;check(task.signal)
        if(ms) await d.seek(ms)
        while(Date.now()<deadline){
          check(task.signal);const f=await d.getFrameData();check(task.signal)
          if(f) {
            const {width:w,height:h}=f
            if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w*h>16777216||f.data.byteLength!==w*h*4) throw new MediaError('execution_failed','微信返回了无效的 RGBA 帧。')
            return {kind:'rgba',width:w,height:h,data:new Uint8Array(f.data.slice(0))}
          }
          await new Promise(r=>setTimeout(r,20))
        }
        throw new MediaError('unavailable','未取得指定位置的视频帧。')
      } finally {try{if(started)await d.stop()}finally{await d.remove()} }
    }
  }
}
