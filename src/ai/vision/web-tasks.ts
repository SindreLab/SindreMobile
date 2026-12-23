import {createWebModelStore} from '../models/web-store.ts'
import { captureImage } from './capture.ts'
import { createAI, type ModelAsset } from '../index.ts'
import { assetURL, hasLocalConnectionPolicy } from '../mediapipe-web.ts'
import { presetModel, type Preset } from './presets.ts'
import { trackWebSource, type TrackingOptions } from './web-capture.ts'

type Source=TexImageSource
type Fileset={wasmLoaderPath:string;wasmBinaryPath:string}
type Options={baseOptions:{modelAssetBuffer:Uint8Array;delegate:'CPU'|'GPU'};runningMode:'IMAGE'|'VIDEO';[name:string]:unknown}
type Factory<T>={createFromOptions(files:Fileset, options:Options):Promise<T>}
type Cat={index:number;score:number;categoryName:string;displayName:string}
type Pt={x:number;y:number;z:number;visibility?:number}
type Hand={landmarks:Pt[][];worldLandmarks:Pt[][];handedness:Cat[][]}
type Gesture=Hand&{gestures:Cat[][]}
type FaceMark={faceLandmarks:Pt[][]}
type Detection={detections:{categories:Cat[];boundingBox?:{originX:number;originY:number;width:number;height:number};keypoints:{x:number;y:number}[]}[]}
type Pose={landmarks:Pt[][];worldLandmarks:Pt[][];close():void}
type Embed={embeddings:{headIndex:number;headName:string;floatEmbedding?:number[];quantizedEmbedding?:Uint8Array}[]}
type MaskOutput={categoryMask?:{width:number;height:number;getAsUint8Array():Uint8Array};close():void}
type Detector<R>={close():void;detect(image:Source):R;detectForVideo(image:Source,ms:number):R}
type Recognizer<R>={close():void;recognize(image:Source):R;recognizeForVideo(image:Source,ms:number):R}
type Segmenter={close():void;segment(image:Source):MaskOutput;segmentForVideo(image:Source,ms:number):MaskOutput}
type Embedder={close():void;embed(image:Source):Embed;embedForVideo(image:Source,ms:number):Embed}
export interface MediaPipeWebVision {
  FilesetResolver:{forVisionTasks(root:string):Promise<Fileset>}
  HandLandmarker:Factory<Detector<Hand>>
  FaceLandmarker:Factory<Detector<FaceMark>>
  FaceDetector:Factory<Detector<Detection>>
  GestureRecognizer:Factory<Recognizer<Gesture>>
  PoseLandmarker:Factory<Detector<Pose>>
  ObjectDetector:Factory<Detector<Detection>>
  ImageSegmenter:Factory<Segmenter>
  ImageEmbedder:Factory<Embedder>
}
type VisionPreset=Exclude<Preset,'audio'|'text'|'textEmbed'>
type Frame={image:Source;time?:number}
type Task<T>={run(frame:Frame):T;close():void}
type FetchTask<T>=(sdk:MediaPipeWebVision,fs:Fileset,o:Options)=>Promise<Task<T>>
function detect<T>(task:Detector<T>):Task<T>{
  return {run:({image,time})=>time===undefined?task.detect(image):task.detectForVideo(image,time),close:()=>task.close()}
}
function resultMap<A,B>(task:Task<A>,map:(a:A)=>B):Task<B>{return {run:f=>map(task.run(f)),close:()=>task.close()}}
/** Official SDK/WASM and models remain optional. Supply only the files your feature will actually use. */
export function createWebVision(loadSDK:()=>Promise<MediaPipeWebVision>, config:{
  wasmRoot?:string; modelRoot?:string; device?:'CPU'|'GPU'; maxHands?:number; confidence?:number
  models?:Partial<Record<VisionPreset,ModelAsset>>
}={}) {
  const {wasmRoot='/mediapipe/wasm',modelRoot='/models',device='CPU',maxHands=1,confidence=.5}=config
  if(!Number.isInteger(maxHands)||maxHands<1 || !Number.isFinite(confidence)||confidence<0||confidence>1)
    throw new TypeError('maxHands 为正整数，confidence 取 0–1。')
  let shared:Promise<{sdk:MediaPipeWebVision;files:Fileset}>|undefined
  const sdkFiles=()=>shared??=(async()=>{
    const url=assetURL(wasmRoot).replace(/\/$/,'')
    const sdk=await loadSDK();return {sdk,files:await sdk.FilesetResolver.forVisionTasks(url)}
  })().catch(e=>{shared=undefined;throw e})
  const storage=createWebModelStore(), saved=new Map<VisionPreset,ModelAsset>()
  function model(key:VisionPreset){let a=saved.get(key);if(!a){a=storage.register(config.models?.[key]??presetModel(key,modelRoot));saved.set(key,a)}return a}
  function build<T>(key:VisionPreset,mode:'IMAGE'|'VIDEO',open:FetchTask<T>,extra:Record<string,unknown>){
    return createAI<Frame,T>({capability:'vision.'+key,models:[model(key)],backend:{
      name:'H5',
      available(){
        if(typeof document==='undefined'||typeof location==='undefined'||typeof WebAssembly==='undefined'||!globalThis.crypto?.subtle)return false
        return hasLocalConnectionPolicy()||{reason:'unavailable',message:"请启用同源资源和 connect-src 'self' 策略后使用。"}
      },
      async open(bytes,signal){
        const {sdk,files}=await sdkFiles()
        if(signal.aborted)throw Error('cancelled')
        const task=await open(sdk,files,{baseOptions:{modelAssetBuffer:bytes,delegate:device},runningMode:mode,...extra})
        return {classify:f=>task.run(f),close:()=>task.close()}
      },
    }})
  }
  function operation<T>(key:VisionPreset,open:FetchTask<T>,extra:Record<string,unknown>={}){
    const still=build(key,'IMAGE',open,extra)
    const videoSessions=new Set<()=>Promise<unknown>>()
    return {
      async once(image?:Source, captureOptions:{signal?:AbortSignal;facingMode?:'user'|'environment'}={}){
        if(image!==undefined)return still.vision.classify({image})
        const warm=await still.models.preload();if(!warm.ok)return warm
        const frame=await captureImage(captureOptions);return frame.ok?still.vision.classify({image:frame.value}):frame
      },
      async track(onResult:(result:T)=>void,options:TrackingOptions={}){
        // Each VIDEO model belongs to a single stream and monotonically increasing clock.
        const video=build(key,'VIDEO',open,extra)
        let resolve!:()=>void
        const disposed=new Promise<void>(r=>resolve=r)
        const own=new AbortController()
        const stop=()=>{own.abort();return disposed}
        const abort=()=>own.abort()
        if(options.signal?.aborted)abort()
        options.signal?.addEventListener('abort',abort,{once:true});videoSessions.add(stop)
        const cleanup=async()=>{
          options.signal?.removeEventListener('abort',abort)
          await video.models.clearCache();videoSessions.delete(stop);resolve()
        }
        const answer=await trackWebSource('vision.'+key,()=>video.models.preload(),
          (image,time)=>video.vision.classify({image,time}),cleanup,onResult,{...options,signal:own.signal})
        if(!answer.ok)await cleanup()
        return answer
      },
      preload:()=>still.models.preload(),
      state:()=>still.models.getAll()[0],
      clear:async()=>{await Promise.all([...videoSessions].map(s=>s()));return still.models.clearCache()},
    }
  }
  const hand=operation('hand',async(s,f,o)=>detect(await s.HandLandmarker.createFromOptions(f,o)),{numHands:maxHands,minHandDetectionConfidence:confidence})
  const gesture=operation('gesture',async(s,f,o)=>{
    const task=await s.GestureRecognizer.createFromOptions(f,o)
    return {run:({image,time})=>time===undefined?task.recognize(image):task.recognizeForVideo(image,time),close:()=>task.close()}
  },{numHands:maxHands,minHandDetectionConfidence:confidence})
  const face=operation('face',async(s,f,o)=>detect(await s.FaceDetector.createFromOptions(f,o)),{minDetectionConfidence:confidence})
  const faceLandmarks=operation('faceLandmarks',async(s,f,o)=>detect(await s.FaceLandmarker.createFromOptions(f,o)),{minFaceDetectionConfidence:confidence})
  const pose=operation('pose',async(s,f,o)=>resultMap(detect(await s.PoseLandmarker.createFromOptions(f,o)),r=>{
    try{return {landmarks:r.landmarks,worldLandmarks:r.worldLandmarks}}finally{r.close()}
  }),{minPoseDetectionConfidence:confidence,outputSegmentationMasks:false})
  const object=operation('object',async(s,f,o)=>detect(await s.ObjectDetector.createFromOptions(f,o)),{scoreThreshold:confidence})
  const segment=operation('segment',async(s,f,o)=>{
    const task=await s.ImageSegmenter.createFromOptions(f,o)
    return {run:({image,time})=>{
      const r=time===undefined?task.segment(image):task.segmentForVideo(image,time)
      try{const m=r.categoryMask;if(!m)throw Error('missing category mask')
        return {width:m.width,height:m.height,categories:m.getAsUint8Array().slice()}}finally{r.close()}
    },close:()=>task.close()}
  },{outputCategoryMask:true,outputConfidenceMasks:false})
  const embed=operation('embed',async(s,f,o)=>{
    const task=await s.ImageEmbedder.createFromOptions(f,o)
    return {run:({image,time})=>time===undefined?task.embed(image):task.embedForVideo(image,time),close:()=>task.close()}
  })
  const ops={hand,gesture,face,faceLandmarks,pose,object,segment,embed}
  return {
    vision:{detectHand:hand.once,detectGesture:gesture.once,detectFace:face.once,getFaceLandmarks:faceLandmarks.once,
      detectPose:pose.once,detectObject:object.once,segment:segment.once,embed:embed.once,
      trackHand:hand.track,trackFace:face.track,trackFaceLandmarks:faceLandmarks.track,trackPose:pose.track,trackObject:object.track,
      trackGesture:gesture.track},
    models:{download:(key:keyof typeof ops,o?:Parameters<typeof storage.download>[1])=>storage.download(model(key).id,o),
      removeDownload:(key:keyof typeof ops)=>{const id=model(key).id;saved.delete(key);return storage.remove(id)},clearDownloads:storage.clearCache,getAll:()=>Object.values(ops).map(x=>x.state()),preload:(key:keyof typeof ops)=>ops[key].preload(),
      clearCache:async()=>{await Promise.all(Object.values(ops).map(x=>x.clear()))}},
  }
}
