import type {ImageEditorDriver,ImageFormat,ImageOutput} from './image-tools.ts'
type NativeRef<F extends string>={width:number;height:number;saveAsync(options:{format:F;compress:number}):Promise<{uri:string;width:number;height:number}>;release():void}
type Context<F extends string>={crop(rect:{originX:number;originY:number;width:number;height:number}):Context<F>;resize(size:{width:number|null;height:number|null}):Context<F>;renderAsync():Promise<NativeRef<F>>;release():void}
type NativeFormats<F extends string>={JPEG:F;PNG:F;WEBP?:F}
/** 原生仅绑定 Expo 官方 ImageManipulator 对象，不将原生依赖打包到 H5/微信。 */
export function createNativeImageEditor<F extends string>(sdk:{ImageManipulator:{manipulate(uri:string):Context<NoInfer<F>>};SaveFormat:NativeFormats<F>},host:{info(uri:string):Promise<{width:number;height:number}>;releaseOwned?(uri:string):Promise<void>|void}):ImageEditorDriver{
  const local=(s:string)=>/^(?:file|content|ph|assets-library):\/\//.test(s)||/^\/(?!\/)/.test(s)
  async function run(source:string,format:ImageFormat,quality:number,operation:(c:Context<F>,w:number,h:number)=>void):Promise<ImageOutput>{
    const {width,height}=await host.info(source)
    if(![width,height].every(v=>Number.isSafeInteger(v)&&v>0&&v<=8192)||width*height>16_777_216)throw RangeError('图片尺寸超限')
    const f=format==='jpeg'?sdk.SaveFormat.JPEG:format==='png'?sdk.SaveFormat.PNG:sdk.SaveFormat.WEBP
    if(f===undefined)throw Error('编码格式不可用')
    const c=sdk.ImageManipulator.manipulate(source);let ref:NativeRef<F>|undefined
    try{operation(c,width,height);ref=await c.renderAsync();const out=await ref.saveAsync({format:f,compress:quality})
      if(!out.uri||out.uri===source||!local(out.uri))throw Error('原生未生成新文件')
      const extension=format==='jpeg'?/\.jpe?g(?:$|[?#])/i:format==='png'?/\.png(?:$|[?#])/i:/\.webp(?:$|[?#])/i
      if(!extension.test(out.uri)||out.width!==ref.width||out.height!==ref.height){
        await host.releaseOwned?.(out.uri);throw Error('原生输出格式或尺寸与请求不符')
      }
      let released=false
      return{...out,type:format,async release(){if(!released){await host.releaseOwned?.(out.uri);released=true}}}
    }finally{ref?.release();c.release()}
  }
  return{platform:'NATIVE',crop(source,[x,y,w,h]){return run(source,'png',1,(c,sw,sh)=>{if(x+w>sw||y+h>sh)throw RangeError('裁剪越界');c.crop({originX:x,originY:y,width:w,height:h})})},
    compress(source,opts){return run(source,opts.format??'jpeg',opts.quality??.8,(c,w,h)=>{const limit=opts.maxSide??1920;if(Math.max(w,h)>limit)c.resize(w>=h?{width:limit,height:null}:{width:null,height:limit})})}}
}
