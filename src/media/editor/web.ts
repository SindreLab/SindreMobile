export {waveform, readWaveform} from './waveform.ts'
import {Input,MP4,QTFF,MATROSKA,WEBM,BlobSource,Output,StreamTarget,Mp4OutputFormat,WebMOutputFormat,Conversion,CanvasSink,
  QUALITY_LOW,QUALITY_MEDIUM,QUALITY_HIGH,type StreamTargetChunk} from 'mediabunny'
import {check,createVideoEditor,MediaError,outputFile,progress,type Driver,type MediaSource} from './common.ts'

const MiB=1024*1024
function input(src:MediaSource) {
  if(typeof Blob==='undefined'||!(src instanceof Blob)||src.size===0||src.size>128*MiB)
    throw new MediaError('unavailable','请选择本地 MP4、MOV、WebM 或 MKV 文件（最大 128 MiB）。')
  // 不加载清单或网络源，避免选中的文本文件触发外部请求。
  return new Input({source:new BlobSource(src),formats:[MP4,QTFF,WEBM,MATROSKA]})
}
function file(blob:Blob){const uri=URL.createObjectURL(blob);return outputFile(uri,()=>URL.revokeObjectURL(uri),blob)}
function boundedOutput(type:string){
  const block=256*1024,parts:Uint8Array<ArrayBuffer>[]=[];let length=0
  const target=new StreamTarget(new WritableStream<StreamTargetChunk>({
    write({position,data}){
      const end=position+data.length
      if(position<0||!Number.isSafeInteger(end)||end>256*MiB)throw new MediaError('unavailable','导出文件超出 256 MiB 限制。')
      length=Math.max(length,end)
      for(let k=0;k<data.length;){const offset=position+k,i=Math.floor(offset/block),j=offset%block
        const dst=parts[i]??=new Uint8Array(block),n=Math.min(data.length-k,block-j)
        dst.set(data.subarray(k,k+n),j);k+=n
      }
    }
  }))
  return {target,finish(){if(!length)throw new MediaError('execution_failed','没有生成视频数据。')
    return new Blob(Array.from({length:Math.ceil(length/block)},(_,i)=>(parts[i]??new Uint8Array(block)).subarray(0,Math.min(block,length-i*block))),{type})}}
}
function dimensions(w:number,h:number) {
  if(!(w>0&&h>0&&w*h<=16777216))throw new MediaError('unavailable','视频帧尺寸超出上限。')
}
/** 可选的 H5 本地编辑驱动，全部由浏览器解码或封装，不上传文件。 */
export const browserMedia:Driver={platform:'web',
  async edit(src,e,task){
    const media=input(src)
    let conversion:Conversion|undefined
    const cancel=()=>{if(conversion?.state==='executing')void conversion.cancel().catch(()=>{})}
    task.signal?.addEventListener('abort',cancel,{once:true})
    try{
      const vt=await media.getPrimaryVideoTrack()
      if(!vt)throw new MediaError('unavailable','文件中没有视频轨道。')
      const [w,h,origin,end,allV,allA]=await Promise.all([vt.getDisplayWidth(),vt.getDisplayHeight(),media.getFirstTimestamp(),media.computeDuration(),media.getVideoTracks(),media.getAudioTracks()])
      dimensions(w,h);check(task.signal)
      if(e.range && origin+e.range.endMs/1000>end+0.0001)throw new MediaError('unavailable','时间范围超过视频长度。')
      if((e.range?(e.range.endMs-e.range.startMs)/1000:end-origin)>1200)throw new MediaError('unavailable','请按 20 分钟以内的片段导出。')
      if(e.crop && (e.crop.x+e.crop.width>w||e.crop.y+e.crop.height>h))throw new MediaError('unavailable','裁剪框超出原图。')
      const fmt=await media.getFormat(),webm=fmt===WEBM||fmt===MATROSKA
      const store=boundedOutput(webm?'video/webm':'video/mp4'),out=new Output({format:webm?new WebMOutputFormat():new Mp4OutputFormat(),target:store.target})
      conversion=await Conversion.init({input:media,output:out,showWarnings:false,
        // 避免长 GOP 中 “精确复制” 返回只有容器头或暴露剪点外画面。
        ...(e.range && {copy:false as const}),
        ...(e.range && {trim:{start:origin+e.range.startMs/1000,end:origin+e.range.endMs/1000}}),
        video:{...(e.crop && {crop:{left:e.crop.x,top:e.crop.y,width:e.crop.width,height:e.crop.height}}),
          ...(e.quality && {quality:({low:QUALITY_LOW,medium:QUALITY_MEDIUM,high:QUALITY_HIGH})[e.quality],forceTranscode:true})},
        ...(e.mute && {audio:{discard:true}})})
      check(task.signal)
      if(!conversion.isValid||[...allV,...(e.mute?[]:allA)].some(track=>!conversion!.utilizedTracks.includes(track)))
        throw new MediaError('unsupported','浏览器不能保留所需轨道或没有相应的编码器。')
      conversion.onProgress=progress(task.onProgress);await conversion.execute();check(task.signal)
      return file(store.finish())
    } finally {task.signal?.removeEventListener('abort',cancel);media.dispose()}
  },
  async frame(src,ms,task){
    const media=input(src)
    try{const t=await media.getPrimaryVideoTrack()
      if(!t)throw new MediaError('unavailable','文件中没有视频轨道。')
      const [w,h,origin,end]=await Promise.all([t.getDisplayWidth(),t.getDisplayHeight(),media.getFirstTimestamp(),t.computeDuration()])
      dimensions(w,h);check(task.signal)
      const when=origin+ms/1000
      if(when>=end)throw new MediaError('unavailable','截图时间超过视频范围。')
      if(!await t.canDecode())throw new MediaError('unsupported','浏览器不支持解码此视频。')
      const frame=await new CanvasSink(t).getCanvas(when);check(task.signal)
      if(!frame)throw new MediaError('unavailable','未取得指定位置的视频帧。')
      const canvas=frame.canvas
      const blob='convertToBlob' in canvas ? await canvas.convertToBlob({type:'image/png'}):await new Promise<Blob>((yes,no)=>canvas.toBlob(b=>b?yes(b):no(new Error('PNG')),'image/png'))
      check(task.signal);return {kind:'image',width:canvas.width,height:canvas.height,actualTimeMs:Math.round((frame.timestamp-origin)*1000),file:file(blob)}
    } finally {media.dispose()}
  }
}
export const video=createVideoEditor(()=>browserMedia)
