import {check,localUri,MediaError,outputFile,progress,type Crop,type Driver} from './common.ts'

type KitOptions={trim?:{startMs:number;endMs:number};trimMode?:'accurate';geometry?:{crop:Crop};preset?:'small'|'balanced'|'high';audio?:'mute'}
type Exported={outputUri:string}
type Job={result():Promise<Exported>;cancel():boolean;dispose?():void}
type Kit={
  createExport(uri:string,options:KitOptions,cb?:(p:{fraction?:number})=>void):Job
  extractThumbnails(uri:string,o:{timesMs:number[];precision:'precise'}):Promise<{thumbnails:{outputUri:string;width:number;height:number;actualTimeMs:number}[]}>
  deleteGeneratedFile(uri:string):Promise<unknown>
}
/** 在自定义原生构建中传入官方 NitroMediaKit；基础包不会加载任何原生二进制。 */
export function nativeMedia(kit:Kit):Driver {
  function file(input:string,path:string) {
    if(!path || path===input)throw new MediaError('execution_failed','原生 SDK 未生成独立文件。')
    return outputFile(path,async()=>{if(await kit.deleteGeneratedFile(path)===false)throw new MediaError('execution_failed','原生平台未能释放生成的临时文件。')})
  }
  return {platform:'native',
    async edit(src,e,task){
      const uri=localUri(src), notify=progress(task.onProgress)
      const job=kit.createExport(uri,{
        ...(e.range && {trim:{...e.range},trimMode:'accurate'}),
        ...(e.crop && {geometry:{crop:{...e.crop}}}), ...(e.quality && {preset:({low:'small',medium:'balanced',high:'high'} as const)[e.quality]}),
        ...(e.mute && {audio:'mute'}),
      },event=>{if(event.fraction!==undefined)notify(event.fraction)})
      const cancel=()=>{try{job.cancel()}catch{/* 已完成。 */}}
      task.signal?.addEventListener('abort',cancel,{once:true});if(task.signal?.aborted)cancel()
      try {const out=file(uri,(await job.result()).outputUri)
        if(task.signal?.aborted){await out.release();check(task.signal)}
        notify(1);return out
      }finally{task.signal?.removeEventListener('abort',cancel);job.dispose?.()}
    },
    async frame(src,atMs,task) {
      const uri=localUri(src),{thumbnails}=await kit.extractThumbnails(uri,{timesMs:[atMs],precision:'precise'})
      const item=thumbnails[0];if(!item)throw new MediaError('execution_failed','未取得指定位置的视频帧。')
      const out=file(uri,item.outputUri)
      if(task.signal?.aborted){await out.release();check(task.signal)}
      if(!(item.width>0 && item.height>0)){await out.release();throw new MediaError('execution_failed','原生帧尺寸无效。')}
      return {kind:'image',file:out,width:item.width,height:item.height,actualTimeMs:item.actualTimeMs}
    }
  }
}
