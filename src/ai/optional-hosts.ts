import {assetURL,hasLocalConnectionPolicy} from './mediapipe-web.ts'
import {captureImage} from './vision/capture.ts'
import {TaskFailure} from './gateway.ts'
import type {OCRInput,OCRDriver,DocumentScanner,NoiseDriver,ScannedPage} from './extras.ts'
type LocalImage=HTMLCanvasElement|Blob
interface OCRWorker {recognize(image:LocalImage):Promise<{data:{text:string}}>;terminate():Promise<unknown>}
type WorkerFactory=(language:string,oem:1,config:{workerPath:string;corePath:string;langPath:string;workerBlobURL:false})=>Promise<OCRWorker>
function check(signal:AbortSignal){if(signal.aborted)throw new TaskFailure('cancelled')}
/** Tesseract 官方浏览器 worker；所有资源均必须同源显式部署，不使用 CDN 默认值。 */
export function createTesseractOCR(createWorker:WorkerFactory,config:{language?:string;workerPath:string;corePath:string;langPath:string}):OCRDriver{
 let worker:Promise<OCRWorker>|undefined,tail=Promise.resolve()
 function get(){
  if(typeof document==='undefined'||typeof Worker==='undefined')return Promise.reject(new TaskFailure('unsupported'))
  if(!hasLocalConnectionPolicy())return Promise.reject(new TaskFailure('unavailable'))
  if(worker)return worker
  const next=Promise.resolve().then(()=>createWorker(config.language??'eng',1,{workerPath:assetURL(config.workerPath),
    corePath:assetURL(config.corePath),langPath:assetURL(config.langPath),workerBlobURL:false})).catch(e=>{if(worker===next)worker=undefined;throw e})
  worker=next;return next
 }
 const close=async()=>{const active=worker;worker=undefined;if(active)await (await active.catch(()=>undefined))?.terminate()}
 return{preload:async()=>{await get()},close,recognize(input,signal){
  const job=tail.then(async()=>{
   check(signal)
   if(typeof document==='undefined'||typeof Blob==='undefined')throw new TaskFailure('unsupported')
   const image=input instanceof Uint8Array?new Blob([Uint8Array.from(input)]):input
   if(!(typeof Blob!=='undefined'&&image instanceof Blob)&&!(typeof HTMLCanvasElement!=='undefined'&&image instanceof HTMLCanvasElement))throw new TaskFailure('unavailable')
   if(image instanceof Blob&&image.size>16*1024*1024)throw new TaskFailure('unavailable')
   let reject!:(error:Error)=>void
   const stopped=new Promise<never>((_,no)=>reject=no)
   const cancel=()=>{reject(new TaskFailure('cancelled'));void close().catch(()=>{})}
   signal.addEventListener('abort',cancel,{once:true})
   try{return await Promise.race([stopped,(async()=>{const w=await get();check(signal);const r=await w.recognize(image);check(signal);return{text:r.data.text}})()])}
   finally{signal.removeEventListener('abort',cancel)}
  })
  tail=job.then(()=>{},()=>{});return job
 }}
}
/** 官方 RN 桥由应用选装；只接收用户已选择的本地文件 URI，不接收 HTTP 地址。 */
export function createNativeOCR(sdk:{recognize(uri:string):Promise<{text:string}>}):OCRDriver{return{async recognize(input,signal){
 if(!input||typeof input!=='object'||!('uri' in input)||typeof input.uri!=='string'||!/^(?:file|content):\/\//i.test(input.uri)||/[\x00-\x1f]/.test(input.uri))throw new TaskFailure('unavailable')
 check(signal);const result=await sdk.recognize(input.uri);check(signal);return{text:result.text}
}}}
export function createWebDocumentScanner(scanner:{extractPaper(image:HTMLCanvasElement,width:number,height:number):HTMLCanvasElement},dimensions={width:1240,height:1754}):DocumentScanner{
 return{async scan(options,signal){
  if(typeof HTMLCanvasElement==='undefined')throw new TaskFailure('unsupported')
  if(!Number.isInteger(dimensions.width)||!Number.isInteger(dimensions.height)||dimensions.width<1||dimensions.height<1||dimensions.width*dimensions.height>16777216)throw new TaskFailure('unavailable')
  let photo=options.image
  if(!photo){const result=await captureImage({signal,facingMode:'environment'});if(!result.ok)throw new TaskFailure(result.reason);photo=result.value}
  check(signal)
  if(!photo.width||!photo.height||photo.width*photo.height>16777216)throw new TaskFailure('unavailable')
  const page=scanner.extractPaper(photo,dimensions.width,dimensions.height)
  if(!page||page.width!==dimensions.width||page.height!==dimensions.height)throw new TaskFailure('execution_failed')
  const blob=await new Promise<Blob>((ok,no)=>page.toBlob(b=>b?ok(b):no(Error('page conversion')),'image/png'))
  check(signal);return[{mime:'image/png',bytes:new Uint8Array(await blob.arrayBuffer())}]
 }}
}
type NativeScanSDK<T extends string>={scanDocument(options:{responseType:T;maxNumDocuments?:number;croppedImageQuality?:number}):Promise<{status?:string;scannedImages?:string[]}>}
/** iOS VisionKit / Android 所选 scanner 插件；Android 可能依赖 GMS、由宿主明确选装。 */
export function createNativeDocumentScanner<T extends string>(sdk:NativeScanSDK<T>,base64Type:T):DocumentScanner{
 let pending=false
 return{async scan(options,signal){
   if(options.image)throw new TaskFailure('unsupported')
   if(pending)throw new TaskFailure('unavailable')
   if(typeof atob!=='function')throw new TaskFailure('unsupported')
   check(signal);pending=true
   try{const result=await sdk.scanDocument({responseType:base64Type,maxNumDocuments:options.maxPages??4,croppedImageQuality:90})
     check(signal);if(result.status==='cancel')throw new TaskFailure('cancelled')
     if(result.status!=='success'||!result.scannedImages?.length||result.scannedImages.length>(options.maxPages??16))throw new TaskFailure('execution_failed')
     if(result.scannedImages.reduce((n,x)=>n+(typeof x==='string'?x.length:100000000),0)>90*1024*1024)throw new TaskFailure('unavailable')
     return result.scannedImages.map(b64=>{
      if(typeof b64!=='string'||b64.length>24*1024*1024)throw new TaskFailure('unavailable')
      const b=Uint8Array.from(atob(b64),ch=>ch.charCodeAt(0))
      const mime:ScannedPage['mime']=b[0]===255&&b[1]===216?'image/jpeg':b[0]===137&&b[1]===80&&b[2]===78&&b[3]===71?'image/png':(()=>{throw new TaskFailure('execution_failed')})()
      return{mime,bytes:b}
     })
   }finally{pending=false}
 }}
}
interface RNNoise{frameSize:number;createDenoiseState():{processFrame(frame:Float32Array):number;destroy():void}}
/** RNNoise 官方算法；输入为标准化 48 kHz 单声道，按官方 PCM16 数值范围缩放并还原。 */
export function createRNNoiseDriver(load:()=>Promise<RNNoise>):NoiseDriver{
 let engine:Promise<RNNoise>|undefined
 return{async denoise(input,signal){
  if(input.sampleRate!==48000)throw new TaskFailure('unavailable')
  check(signal);const sdk=await (engine??=load().catch(e=>{engine=undefined;throw e}))
  if(sdk.frameSize!==480)throw new TaskFailure('unavailable')
  check(signal);const state=sdk.createDenoiseState(),out=new Float32Array(input.samples.length),frame=new Float32Array(480)
  try{for(let offset=0;offset<out.length;offset+=480){
   check(signal);frame.fill(0);const n=Math.min(480,out.length-offset)
   for(let i=0;i<n;i++)frame[i]=input.samples[offset+i]*32768
   state.processFrame(frame)
   for(let i=0;i<n;i++)out[offset+i]=Math.min(1,Math.max(-1,frame[i]/32768))
   if(offset&&offset%48000===0)await new Promise<void>(r=>setTimeout(r,0))
  }check(signal);return{samples:out,sampleRate:48000}
  }finally{state.destroy()}
 }}
}
