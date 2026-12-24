import {createAI, type ModelAsset} from '../index.ts'
import {cards,getModelSource} from '../models/catalog.ts'
import {capabilityFailure, type Result} from '../../platform/capability.ts'
export interface NativeVisionTasksBridge {
  supported(): boolean
  sha256(bytes:Uint8Array):Promise<string>
  readNamedModel(file:string):Promise<Uint8Array>
  openVision(kind:keyof NativeResults,bytes:Uint8Array,video:boolean,count:number,confidence:number):Promise<string>
  visionFrame(handle:string,bytes:Uint8Array,timestamp:number):Promise<unknown>
  close(handle:string):Promise<void>
}
export type Category={index:number;score:number;categoryName:string;displayName:string}
export type Landmark={x:number;y:number;z:number;visibility?:number}
type Hands={landmarks:Landmark[][];worldLandmarks:Landmark[][];handedness:Category[][]}
type Detections={detections:{categories:Category[];boundingBox:{originX:number;originY:number;width:number;height:number};keypoints:{x:number;y:number}[]}[]}
export interface NativeResultPayloads {
  hand:Hands; gesture:Hands&{gestures:Category[][]}; face:Detections; faceLandmarks:{faceLandmarks:Landmark[][]}
  pose:{landmarks:Landmark[][];worldLandmarks:Landmark[][]};object:Detections
  segment:{width:number;height:number;categories:Uint8Array}
  embed:{embeddings:{headIndex:number;headName:string;floatEmbedding:number[]}[]}
}
export type NativeResults={ [K in keyof NativeResultPayloads]: NativeResultPayloads[K]&{imageSize?:{width:number;height:number}} }
type Frame={bytes:Uint8Array;timestamp:number}
/** 由应用已获授权的摄像头或媒体源提供帧；不会自动打开或上传。stop 必须能取消迟到的授权/帧。 */
export interface NativeFrames {
  start(receive:(bytes:Uint8Array,timestampMs:number)=>void, fail:(error:unknown)=>void, signal:AbortSignal):Promise<()=>void>|(()=>void)
}
export interface NativeTaskOptions {
  allowsUsageMetrics?:()=>boolean
  maxHands?:number;confidence?:number;models?:Partial<Record<keyof NativeResults,ModelAsset>>
  capture?: (signal:AbortSignal)=>Promise<Result<Uint8Array>>
  frames?:NativeFrames
}
export function bindNativeVisionTasks(get:()=>NativeVisionTasksBridge|null,options:NativeTaskOptions={},
  onBackground?:(stop:()=>void)=>()=>void) {
  const {maxHands=1,confidence=.5}=options
  if(!Number.isInteger(maxHands)||maxHands<1||maxHands>16||!Number.isFinite(confidence)||confidence<0||confidence>1)throw TypeError('maxHands 为 1–16，confidence 为 0–1。')
  const permitted=()=>options.allowsUsageMetrics?.()===true
  function native(){const n=get();if(!n||!permitted())throw Error('native unavailable');return n}
  function build<K extends keyof NativeResults>(kind:K,video:boolean){
    const {file,sha256,size}=getModelSource(kind),user=options.models?.[kind]
    return createAI<Frame,NativeResults[K]>({capability:'vision.'+kind,models:[user??{
      id:kind,version:'google-v1',license:'https://developers.google.com/edge/mediapipe/solutions/'+cards[kind]+'#models',
      size,sha256,load:()=>native().readNamedModel(file)}],digest:b=>native().sha256(b),
      backend:{name:'EXPO',available(){const m=get();if(!m?.supported()||typeof m.openVision!=='function')return false
        return permitted()||{reason:'permission_denied',message:'尚未同意本地 SDK 的使用指标说明。'}},
        async open(bytes,signal){if(signal.aborted)throw Error('cancelled');const m=native()
          const h=await m.openVision(kind,bytes,video,maxHands,confidence)
          return {async classify(f){if(!permitted()||!(f.bytes instanceof Uint8Array)||!f.bytes.length||f.bytes.length>16*1024*1024)throw Error('invalid frame')
            return await m.visionFrame(h,f.bytes,f.timestamp) as NativeResults[K]},close:()=>m.close(h)}
        }} })
  }
  function operation<K extends keyof NativeResults>(kind:K){
    const still=build(kind,false), active=new Set<()=>Promise<void>>()
    async function once(image?:Uint8Array,opt:{signal?:AbortSignal}={}):Promise<Result<NativeResults[K]>>{
      if(image!==undefined)return still.vision.classify({bytes:image,timestamp:-1})
      if(!options.capture)return capabilityFailure('vision.'+kind,'EXPO','unsupported','未配置能取得授权的原生拍照入口，请提供图像。')
      const warm=await still.models.preload();if(!warm.ok)return warm
      const signal=opt.signal??new AbortController().signal
      if(signal.aborted)return capabilityFailure('vision.'+kind,'EXPO','cancelled','已取消。')
      try{const f=await options.capture(signal);if(!f.ok)return f
        if(signal.aborted)return capabilityFailure('vision.'+kind,'EXPO','cancelled','已取消。')
        return still.vision.classify({bytes:f.value,timestamp:-1})
      }catch{return capabilityFailure('vision.'+kind,'EXPO','execution_failed','拍照失败。')}
    }
    async function track(onResult:(r:NativeResults[K])=>void,opt:{frames?:NativeFrames;signal?:AbortSignal;maxFps?:number;onError?:(m:string)=>void}={}):
      Promise<Result<{stop:()=>void;finished:Promise<void>;stats:()=>{processed:number;dropped:number}}>>{
      const source=opt.frames??options.frames, fps=opt.maxFps??12, name='vision.'+kind
      if(!source)return capabilityFailure(name,'EXPO','unsupported','未配置原生摄像头帧源。')
      if(!Number.isFinite(fps)||fps<=0||fps>60)throw TypeError('maxFps 应大于 0，不超过 60。')
      if(opt.signal?.aborted)return capabilityFailure(name,'EXPO','cancelled','已取消。')
      const video=build(kind,true),own=new AbortController()
      let resolve!:()=>void,processed=0,dropped=0,last=-Infinity,busy=false,stopInput:(()=>void)|undefined,unwatch:(()=>void)|undefined
      const finished=new Promise<void>(r=>resolve=r)
      const stop=()=>{if(!own.signal.aborted){own.abort();opt.signal?.removeEventListener('abort',stop);unwatch?.()
        try{stopInput?.()}catch{};void video.models.clearCache().finally(()=>{active.delete(terminate);resolve()})}}
      const terminate=()=>{stop();return finished}
      active.add(terminate);opt.signal?.addEventListener('abort',stop,{once:true});unwatch=onBackground?.(stop)
      const fail=(message:string)=>{if(own.signal.aborted)return;try{opt.onError?.(message)}finally{stop()}}
      const result=await video.models.preload();if(!result.ok){stop();await finished;return result}
      if(own.signal.aborted){await finished;return capabilityFailure(name,'EXPO','cancelled','已取消。')}
      try{
        const onFrame=(bytes:Uint8Array,time:number)=>{
          if(own.signal.aborted)return
          if(!Number.isSafeInteger(time)||time<0||time<=last||time-last<1000/fps||busy){dropped++;return}
          last=time;busy=true
          // Copy ownership once: some camera producers reuse the same storage after callback return.
          void video.vision.classify({bytes:Uint8Array.from(bytes),timestamp:time}).then(answer=>{
            if(own.signal.aborted)return
            if(!answer.ok){fail(answer.message);return}
            processed++;onResult(answer.value)
          }).catch(()=>fail('识别回调未完成。')).finally(()=>{busy=false})
        }
        const pending=Promise.resolve(source.start(onFrame,()=>fail('摄像头帧源失败。'),own.signal))
        void pending.then(end=>{if(own.signal.aborted){try{end()}catch{}}else stopInput=end},()=>{})
        const aborted=new Promise<undefined>(r=>{if(own.signal.aborted)r(undefined);else own.signal.addEventListener('abort',()=>r(undefined),{once:true})})
        const end=await Promise.race([pending,aborted])
        if(!end||own.signal.aborted){stop();return capabilityFailure(name,'EXPO','cancelled','已取消。')}
        return {ok:true,value:{stop,finished,stats:()=>({processed,dropped})}}
      }catch{stop();return capabilityFailure(name,'EXPO','execution_failed','无法启动摄像头帧源。')}
    }
    return {once,track,state:()=>still.models.getAll()[0],preload:()=>still.models.preload(),clear:async()=>{await Promise.all([...active].map(s=>s()));return still.models.clearCache()}}
  }
  const hand=operation('hand'),gesture=operation('gesture'),face=operation('face'),faceLandmarks=operation('faceLandmarks'),pose=operation('pose'),object=operation('object'),segment=operation('segment'),embed=operation('embed')
  const ops={hand,gesture,face,faceLandmarks,pose,object,segment,embed}
  return {vision:{detectHand:hand.once,detectGesture:gesture.once,detectFace:face.once,getFaceLandmarks:faceLandmarks.once,detectPose:pose.once,detectObject:object.once,segment:segment.once,embed:embed.once,
    trackHand:hand.track,trackGesture:gesture.track,trackFace:face.track,trackFaceLandmarks:faceLandmarks.track,trackPose:pose.track,trackObject:object.track},
    models:{getAll:()=>Object.values(ops).map(o=>o.state()),preload:(kind:keyof NativeResults)=>ops[kind].preload(),clearCache:async()=>{await Promise.all(Object.values(ops).map(o=>o.clear()))}}}
}
