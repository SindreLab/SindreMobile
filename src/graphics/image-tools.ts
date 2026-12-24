import {editImage,type PixelImage} from './image-processing.ts'
import {isImageMark,type ImageMark} from './annotation.ts'
import {capabilityFailure,type Result,type Reason} from '../platform/capability.ts'
import type { MobileFile } from '../storage/file/reference.ts'

export type ImageRect=readonly [x:number,y:number,width:number,height:number]
export type ImageInput=PixelImage|Blob|string|MobileFile
export type ImageFormat='jpeg'|'png'|'webp'
export type ImageOutput={uri:string;width:number;height:number;blob?:Blob;type?:ImageFormat;release():void|Promise<void>}
export type CompressOptions={quality?:number;maxSide?:number;format?:ImageFormat;signal?:AbortSignal}
type AnnotationOptions={radius?:number;color?:readonly [number,number,number]}
export type ImageEditorDriver={
  platform:string
  crop?(source:string,rect:ImageRect):Promise<ImageOutput>
  compress?(source:string,options:CompressOptions):Promise<ImageOutput>
  annotate?(source:string,marks:readonly ImageMark[],options:AnnotationOptions):Promise<ImageOutput>
}
const bindings=new Set<{driver:ImageEditorDriver}>(), maxPixels=16_777_216
export function setImageEditor(driver:ImageEditorDriver){const entry={driver};bindings.add(entry);return()=>{bindings.delete(entry)}}
function limits(w:number,h:number){if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>8192||h>8192||w*h>maxPixels)throw new RangeError('图像尺寸超出处理预算。')}
function rectangle(rect:ImageRect){if(!Array.isArray(rect)||rect.length!==4||!rect.every(Number.isSafeInteger)||rect[0]<0||rect[1]<0||rect[2]<1||rect[3]<1)throw new RangeError('裁剪区域无效。');limits(rect[2],rect[3])}
function pixels(p:unknown):p is PixelImage{return !!p&&typeof p==='object'&&'data' in p&&'width' in p&&'height' in p}
function unwrap(src:ImageInput):PixelImage|Blob|string{
  if(pixels(src)||typeof src==='string'||typeof Blob!=='undefined'&&src instanceof Blob)return src
  if(src && typeof src==='object'&&'name' in src){const f=src as MobileFile;if(typeof f.path==='string')return f.path;if(typeof Blob!=='undefined'&&f.blob instanceof Blob)return f.blob}
  throw new RangeError('请输入本地图片对象。')
}
function local(path:string){return path.length<=8192&&!/[\0\r\n]/.test(path)&&(/^(?:wxfile|file|content|ph|assets-library):\/\//i.test(path)||/^\/(?!\/)/.test(path)||/^https?:\/\/(?:tmp|usr)\//i.test(path))}
const fail=<T>(name:string,reason:Reason,platform='local')=>capabilityFailure<T>('image.'+name,platform,reason,
  reason==='unsupported'?'当前平台尚未提供此图像处理能力。':reason==='cancelled'?'图片处理已取消。':'图像处理失败，请检查输入尺寸、格式或参数。')
const ok=<T>(value:T):Result<T>=>({ok:true,value})

/** 复用原图像标注点/测距语义和不可变像素复制。轻量栅格输出，仅画点和带端点的距离线，不隐藏原始测量数据。 */
export function annotatePixels(input:PixelImage,marks:readonly ImageMark[],opts:AnnotationOptions={}):PixelImage{
  limits(input.width,input.height);if(!Array.isArray(marks)||marks.length>128)throw new RangeError('标注数量无效。')
  const {radius=3,color=[35,106,208]}=opts
  if(!Number.isSafeInteger(radius)||radius<1||radius>8||!Array.isArray(color)||color.length!==3||!color.every(v=>Number.isInteger(v)&&v>=0&&v<=255))throw new RangeError('标注样式无效。')
  if(!marks.every(m=>isImageMark(m,input.width,input.height)))throw new RangeError('标注不属于当前图片。')
  let cost=0;for(const mark of marks)cost+=(mark.kind==='point'?1:Math.ceil(Math.hypot(mark.to[0]-mark.from[0],mark.to[1]-mark.from[1]))+1)*(2*radius+1)**2
  if(cost>32_000_000)throw new RangeError('标注超出处理预算。')
  const output=editImage(input),{width,height,data}=output
  const dot=(x:number,y:number,r:number)=>{x=Math.round(x);y=Math.round(y)
    for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++)
      if(dx*dx+dy*dy<=r*r&&x+dx>=0&&x+dx<width&&y+dy>=0&&y+dy<height){const i=4*((y+dy)*width+x+dx);data[i]=color[0];data[i+1]=color[1];data[i+2]=color[2];data[i+3]=255}}
  for(const mark of marks){
    if(mark.kind==='point'){dot(mark.at[0],mark.at[1],radius);continue}
    const [ax,ay]=mark.from,[bx,by]=mark.to,steps=Math.max(1,Math.ceil(Math.hypot(bx-ax,by-ay)))
    for(let i=0;i<=steps;i++)dot(ax+(bx-ax)*i/steps,ay+(by-ay)*i/steps,Math.max(1,Math.floor(radius/2)))
    dot(ax,ay,radius);dot(bx,by,radius)
  }
  return output
}
function canvas(w:number,h:number){limits(w,h);const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d');if(!ctx)throw Error('Canvas');return {c,ctx}}
function copyPixels(ctx:CanvasRenderingContext2D,src:PixelImage){limits(src.width,src.height);ctx.putImageData(new ImageData(new Uint8ClampedArray(editImage(src).data),src.width,src.height),0,0)}
async function decode(blob:Blob){if(blob.size<1||blob.size>64*1024*1024||typeof createImageBitmap!=='function')throw RangeError('图片字节无效。');const b=await createImageBitmap(blob);try{limits(b.width,b.height);return b}catch(e){b.close();throw e}}
async function encode(c:HTMLCanvasElement,format:ImageFormat,quality:number):Promise<ImageOutput>{
  const mime='image/'+format,blob=await new Promise<Blob|null>(resolve=>c.toBlob(resolve,mime,quality))
  if(!blob||!blob.size||blob.type!==mime)throw Error('编码器不支持')
  const uri=URL.createObjectURL(blob);let released=false
  return {uri,blob,width:c.width,height:c.height,type:format,release(){if(!released){released=true;URL.revokeObjectURL(uri)}}}
}
function wxDriver():ImageEditorDriver|undefined{
  type Call<T,R>=(o:T&{success:(r:R)=>void;fail:()=>void})=>void
  type Info={width:number;height:number;type?:string}
  const wx=(globalThis as {wx?:{compressImage?:Call<{src:string;quality:number;compressedWidth?:number;compressedHeight?:number},{tempFilePath:string}>;getImageInfo?:Call<{src:string},Info>}}).wx
  if(!wx?.compressImage||!wx.getImageInfo)return
  const info=(src:string)=>new Promise<Info>((resolve,reject)=>wx.getImageInfo!({src,success:resolve,fail:reject}))
  return{platform:'WEAPP',async compress(source,o){
    const before=await info(source);limits(before.width,before.height)
    const scale=Math.min(1,(o.maxSide??1920)/Math.max(before.width,before.height))
    const r=await new Promise<{tempFilePath:string}>((resolve,reject)=>wx.compressImage!({src:source,quality:Math.round((o.quality??.8)*100),
      ...(scale<1?before.width>=before.height?{compressedWidth:Math.round(before.width*scale)}:{compressedHeight:Math.round(before.height*scale)}:{}),
      success:resolve,fail:reject}))
    if(!r.tempFilePath||r.tempFilePath===source||!local(r.tempFilePath))throw Error('没有新图片')
    const after=await info(r.tempFilePath);limits(after.width,after.height)
    const t=after.type==='jpg'?'jpeg':after.type,format=['jpeg','png','webp'].includes(t??'')?t as ImageFormat:undefined
    if(o.format!==undefined&&format!==o.format)throw Error('不支持显式编码格式')
    if(Math.max(after.width,after.height)>Math.max(1,Math.round(Math.max(before.width,before.height)*scale))+1)throw Error('实际压缩尺寸超出设定')
    return{uri:r.tempFilePath,width:after.width,height:after.height,type:format,release(){/* 宿主回收临时路径 */}}
  }}
}
function checked(output:ImageOutput,source?:string){
  if(!output||typeof output.uri!=='string'||!output.uri||output.uri===source||typeof output.release!=='function')throw Error('未生成新图像')
  limits(output.width,output.height);return output
}
function currentDriver(){return [...bindings].at(-1)?.driver??wxDriver()}
function browser(){return typeof document!=='undefined' && typeof Blob==='function'}
async function crop(src:PixelImage,rect:ImageRect):Promise<Result<PixelImage>>
async function crop(src:Blob|string|MobileFile,rect:ImageRect):Promise<Result<ImageOutput>>
async function crop(src:ImageInput,rect:ImageRect):Promise<Result<PixelImage|ImageOutput>>{
  try{rectangle(rect);const input=unwrap(src)
    if(pixels(input)){limits(input.width,input.height);return ok(editImage(input,{crop:rect}))}
    if(typeof input==='string'){const driver=currentDriver();if(!local(input))return fail('crop','unavailable');if(!driver?.crop)return fail('crop','unsupported',driver?.platform);const out=checked(await driver.crop(input,rect),input);if(out.width!==rect[2]||out.height!==rect[3]){await out.release();throw Error('裁剪尺寸不符')}return ok(out)}
    if(!browser())return fail('crop','unsupported')
    const b=await decode(input);try{const [x,y,w,h]=rect;if(x+w>b.width||y+h>b.height)throw RangeError('裁剪越界')
      const {c,ctx}=canvas(w,h);ctx.drawImage(b,x,y,w,h,0,0,w,h);return ok(await encode(c,'png',1))}finally{b.close()}
  }catch{return fail('crop','execution_failed')}
}
async function annotate(src:PixelImage,marks:readonly ImageMark[],options?:AnnotationOptions):Promise<Result<PixelImage>>
async function annotate(src:Blob|string|MobileFile,marks:readonly ImageMark[],options?:AnnotationOptions):Promise<Result<ImageOutput>>
async function annotate(src:ImageInput,marks:readonly ImageMark[],options:AnnotationOptions={}):Promise<Result<PixelImage|ImageOutput>>{
  try{const input=unwrap(src)
    if(pixels(input))return ok(annotatePixels(input,marks,options))
    if(typeof input==='string'){const driver=currentDriver();if(!local(input))return fail('annotate','unavailable');return driver?.annotate?ok(checked(await driver.annotate(input,marks,options),input)):fail('annotate','unsupported',driver?.platform)}
    if(!browser())return fail('annotate','unsupported')
    const b=await decode(input);try{const {c,ctx}=canvas(b.width,b.height);ctx.drawImage(b,0,0)
      const output=annotatePixels(ctx.getImageData(0,0,b.width,b.height),marks,options);copyPixels(ctx,output);return ok(await encode(c,'png',1))}finally{b.close()}
  }catch{return fail('annotate','execution_failed')}
}
async function compress(src:ImageInput,options:CompressOptions={}):Promise<Result<ImageOutput>>{
  const {quality=.8,maxSide=1920,format='jpeg',signal}=options
  if(typeof quality!=='number'||!Number.isFinite(quality)||quality<0||quality>1||!Number.isSafeInteger(maxSide)||maxSide<1||maxSide>8192||!['jpeg','png','webp'].includes(format))return fail('compress','unavailable')
  if(signal?.aborted)return fail('compress','cancelled')
  let result:ImageOutput|undefined
  try{const input=unwrap(src)
    if(typeof input==='string'){const driver=currentDriver();if(!local(input))return fail('compress','unavailable');if(!driver?.compress)return fail('compress','unsupported',driver?.platform);result=checked(await driver.compress(input,{...options,quality,maxSide}),input)}
    else{
      if(!browser())return fail('compress','unsupported')
      const b=pixels(input)?null:await decode(input)
      try{limits(input&&pixels(input)?input.width:b!.width,pixels(input)?input.height:b!.height);const w=pixels(input)?input.width:b!.width,h=pixels(input)?input.height:b!.height,k=Math.min(1,maxSide/Math.max(w,h))
        const {c,ctx}=canvas(Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k)))
        if(format==='jpeg'){ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height)}
        if(pixels(input)){const orig=canvas(w,h);copyPixels(orig.ctx,input);ctx.drawImage(orig.c,0,0,c.width,c.height)}
        else ctx.drawImage(b!,0,0,c.width,c.height)
        result=await encode(c,format,quality)
      }finally{b?.close()}
    }
    if(Math.max(result.width,result.height)>maxSide||options.format!==undefined&&result.type!==options.format){await result.release();return fail('compress','execution_failed')}
    if(signal?.aborted){await result.release();return fail('compress','cancelled')}
    return ok(result)
  }catch{return fail('compress',signal?.aborted?'cancelled':'execution_failed')}
}
/** 公共 image 与原相册 pick 及 AI removeBackground 组合，保留高级图形数据接口。 */
export const imageTools={crop,annotate,compress}
