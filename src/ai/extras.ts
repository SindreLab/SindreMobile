import {TaskFailure,resultTask,type AIRequestOptions,type RemoteAIService} from './gateway.ts'
import type {Result} from '../platform/capability.ts'
export type OCRInput=Uint8Array|Blob|HTMLCanvasElement|{uri:string}
export interface OCRDriver {
  recognize(input:OCRInput,signal:AbortSignal):Promise<{text:string}>
  preload?():Promise<void>
  close?():Promise<void>
}
export type ScannedPage={mime:'image/png'|'image/jpeg';bytes:Uint8Array}
export interface DocumentOptions {image?:HTMLCanvasElement;maxPages?:number}
export interface DocumentScanner {scan(options:DocumentOptions,signal:AbortSignal):Promise<ScannedPage[]>}
export type AudioPCM={samples:Float32Array;sampleRate:number}
export interface NoiseDriver {denoise(input:AudioPCM,signal:AbortSignal):Promise<AudioPCM>}
export interface AIExtrasHost {
  ocr?:OCRDriver
  document?:DocumentScanner
  denoise?:NoiseDriver
  service?:RemoteAIService
  allowsRemote?:()=>boolean
}
type ImageSource=TexImageSource|Uint8Array
type Raster={source:ImageSource;width:number;height:number;rgba:Uint8Array}
type Mask={width:number;height:number;categories:Uint8Array}
const validSize=(w:number,h:number)=>Number.isSafeInteger(w)&&Number.isSafeInteger(h)&&w>0&&h>0&&w*h<=16777216
function getRaster(source:HTMLCanvasElement|Raster):Raster {
 if(typeof HTMLCanvasElement!=='undefined'&&source instanceof HTMLCanvasElement){
   if(!validSize(source.width,source.height))throw new TaskFailure('unavailable')
   const ctx=source.getContext('2d');if(!ctx)throw new TaskFailure('unavailable')
   return{source,width:source.width,height:source.height,rgba:new Uint8Array(ctx.getImageData(0,0,source.width,source.height).data)}
 }
 const image=source as Raster
 if(!image||!validSize(image.width,image.height)||!(image.rgba instanceof Uint8Array)||image.rgba.length!==4*image.width*image.height||!image.source)throw new TaskFailure('unavailable')
 return image
}
/** 按已取得的前景类别更新原图 alpha，不改变原始像素、坐标、背景类别及模型输出。 */
export function applyForegroundMask(image:Raster,mask:Mask,foreground:readonly number[]){
 if(!validSize(mask.width,mask.height)||!(mask.categories instanceof Uint8Array)||mask.categories.length!==mask.width*mask.height||
   !foreground.length||foreground.some(x=>!Number.isInteger(x)||x<0||x>255))throw new TaskFailure('unavailable')
 const data=Uint8Array.from(image.rgba),active=new Set(foreground)
 for(let y=0;y<image.height;y++){const sy=Math.min(mask.height-1,Math.floor((y+.5)*mask.height/image.height))
   for(let x=0;x<image.width;x++){const sx=Math.min(mask.width-1,Math.floor((x+.5)*mask.width/image.width))
     if(!active.has(mask.categories[sy*mask.width+sx]))data[(y*image.width+x)*4+3]=0}}
 return {width:image.width,height:image.height,rgba:data}
}
const validPCM=(p:AudioPCM)=>p?.samples instanceof Float32Array&&Number.isInteger(p.sampleRate)&&p.sampleRate>=8000&&p.sampleRate<=192000&&p.samples.length>0&&p.samples.length<=120*p.sampleRate&&p.samples.every(x=>Number.isFinite(x)&&Math.abs(x)<=1)
export function createExtras(resolve:()=>AIExtrasHost|undefined,platform:()=>string,
 segment:(source:ImageSource,opts:{signal:AbortSignal})=>Promise<Result<Mask>>){
 return{
  ocr:{
   scan:(input:OCRInput,options:AIRequestOptions={})=>resultTask('ocr.scan',platform,options,async signal=>{
     const host=resolve()?.ocr;if(!host)throw new TaskFailure('unsupported')
     const result=await host.recognize(input,signal)
     if(typeof result?.text!=='string'||result.text.length>1048576)throw new TaskFailure('execution_failed')
     return result
   }),
   preload:(options:AIRequestOptions={})=>resultTask('ocr.preload',platform,options,async()=>{const preload=resolve()?.ocr?.preload;if(!preload)throw new TaskFailure('unsupported');await preload()}),
   close:()=>resolve()?.ocr?.close?.(),
  },
  document:{
   scan:(options:DocumentOptions&AIRequestOptions={})=>resultTask('document.scan',platform,options,async signal=>{
     const host=resolve()?.document;if(!host)throw new TaskFailure('unsupported')
     if(options.maxPages!==undefined&&(!Number.isInteger(options.maxPages)||options.maxPages<1||options.maxPages>16))throw new TaskFailure('unavailable')
     const pages=await host.scan(options,signal)
     if(!Array.isArray(pages)||!pages.length||pages.length>16||pages.reduce((n,p)=>n+(p?.bytes?.length??67108865),0)>64*1024*1024||pages.some(p=>!['image/png','image/jpeg'].includes(p.mime)||!(p.bytes instanceof Uint8Array)||!p.bytes.length||p.bytes.byteLength>16*1024*1024))throw new TaskFailure('execution_failed')
     return pages
   }),
  },
  imageAI:{
   removeBackground:(source:HTMLCanvasElement|Raster,options:AIRequestOptions&{foregroundLabels?:readonly number[]}={})=>resultTask('image.removeBackground',platform,options,async signal=>{
     const raster=getRaster(source),result=await segment(raster.source,{signal})
     if(!result.ok)throw new TaskFailure(result.reason)
     if(signal.aborted)throw new TaskFailure('cancelled')
     return applyForegroundMask(raster,result.value,options.foregroundLabels??[1])
   }),
  },
  denoise:(input:AudioPCM,options:AIRequestOptions={})=>resultTask('audio.denoise',platform,options,async signal=>{
    const host=resolve()?.denoise;if(!host)throw new TaskFailure('unsupported')
    if(!validPCM(input))throw new TaskFailure('unavailable')
    const out=await host.denoise({samples:Float32Array.from(input.samples),sampleRate:input.sampleRate},signal)
    if(!validPCM(out)||out.sampleRate!==input.sampleRate||out.samples.length!==input.samples.length)throw new TaskFailure('execution_failed')
    return out
  }),
 }
}
