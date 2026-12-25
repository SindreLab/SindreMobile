import {createExtras,type AIExtrasHost} from './extras.ts'
import {createGateway} from './gateway.ts'
import {capabilityFailure, type Result} from '../platform/capability.ts'
import type {createWebVision} from './vision/web-tasks.ts'
import type {createMediaPipeAI} from './mediapipe-web.ts'
import type {createWebLanguageAudio} from './web-language-audio.ts'
import type {bindNativeVisionTasks, NativeFrames} from './native/vision.ts'
import type {bindNativeMediaPipe} from './native/adapter.ts'
import type {bindNativeLanguageAudio} from './native/language-audio.ts'
import type {bindNativeSpeech} from './native/speech.ts'
import type {buildAssetStore} from './models/asset-store.ts'
import type {ModelAsset} from './index.ts'

type WebVision=ReturnType<typeof createWebVision>
type NativeVision=ReturnType<typeof bindNativeVisionTasks>
type WebLanguage=ReturnType<typeof createWebLanguageAudio>
type BuiltAssetStore=ReturnType<typeof buildAssetStore>
// 已经自行实现离线仓库的宿主无需补写可选的可用性检查。
type AssetStore=Omit<BuiltAssetStore,'isSupported'>&{isSupported?:BuiltAssetStore['isSupported']}
/** 在宿主入口绑定已选择的本地 SDK；未选的能力不会引入依赖、申请权限或改变网络策略。 */
export type MobileAIHost=(
  |{platform:'h5';vision?:WebVision;classifier?:ReturnType<typeof createMediaPipeAI>;language?:WebLanguage}
  |{platform:'native';vision?:NativeVision;classifier?:ReturnType<typeof bindNativeMediaPipe>;
    language?:ReturnType<typeof bindNativeLanguageAudio>;speech?:ReturnType<typeof bindNativeSpeech>}
  |{platform:'weapp'}
)&{assets?:AssetStore;extras?:AIExtrasHost}
type Image=TexImageSource|Uint8Array
type Capture={signal?:AbortSignal;facingMode?:'user'|'environment'}
type Track=Capture&{maxFps?:number;onError?:(message:string)=>void;video?:HTMLVideoElement;preview?:HTMLVideoElement;frames?:NativeFrames}
type Session={stop():void;finished:Promise<void>}
type PCM=Parameters<WebLanguage['audio']['classify']>[0]
type AsyncResult<T>=Promise<Result<T>>
type Key=Parameters<WebVision['models']['preload']>[0]|Parameters<WebLanguage['models']['preload']>[0]|'classifier'
const visionKeys=new Set<Key>(['hand','gesture','face','faceLandmarks','pose','object','segment','embed'])
const missing=(name:string,platform:string,detail='尚未配置此本地能力。请在应用入口绑定对应的可选 SDK；不会切换到云端。')=>
  Promise.resolve(capabilityFailure<never>(name,platform,'unsupported',detail))
const invalid=(name:string,platform:string,detail:string)=>Promise.resolve(capabilityFailure<never>(name,platform,'unavailable',detail))

/** 每个应用可单独创建；模块提供一个适用于普通单应用的实例。重新绑定不释放调用方所有的 SDK。 */
export function createAIWorkspace(){
  let host:MobileAIHost|undefined
  function configure(next:MobileAIHost){
    const snapshot=Object.freeze({...next});host=snapshot
    return ()=>{if(host===snapshot)host=undefined}
  }
  function once<T>(key:string,w:(e:WebVision['vision'])=>(image?:TexImageSource,options?:Capture)=>AsyncResult<T>,
    n:(e:NativeVision['vision'])=>(image?:Uint8Array,options?:Capture)=>AsyncResult<T>){
    return (image?:Image,options:Capture={}):AsyncResult<T>=>{
      const h=host,cap='vision.'+key
      if(options.signal?.aborted)return Promise.resolve(capabilityFailure<T>(cap,h?.platform??'UNBOUND','cancelled','已取消。'))
      if(h?.platform==='h5'&&h.vision)return image instanceof Uint8Array?invalid(cap,h.platform,'H5 请传入已解码的图片、视频或画布。'):w(h.vision.vision)(image,options)
      if(h?.platform==='native'&&h.vision)return image!==undefined&&!(image instanceof Uint8Array)?invalid(cap,h.platform,'原生请传入 JPEG / PNG 字节。'):n(h.vision.vision)(image,options)
      return missing(cap,h?.platform??'UNBOUND')
    }
  }
  function track<T>(name:string,w:(e:WebVision['vision'])=>(onResult:(r:T)=>void,options:Track)=>AsyncResult<Session>,
    n:(e:NativeVision['vision'])=>(onResult:(r:T)=>void,options:Track)=>AsyncResult<Session>){
    return (onResult:(r:T)=>void,options:Track={}):AsyncResult<Session>=>{
      const h=host,cap='vision.'+name
      if(options.signal?.aborted)return Promise.resolve(capabilityFailure<Session>(cap,h?.platform??'UNBOUND','cancelled','已取消。'))
      if(options.maxFps!==undefined&&(!Number.isFinite(options.maxFps)||options.maxFps<1||options.maxFps>60))return invalid(cap,h?.platform??'UNBOUND','帧率范围为 1–60。')
      if(h?.platform==='h5'&&h.vision)return options.frames?invalid(cap,h.platform,'H5 请传入已授权的视频，或使用默认取景器。'):w(h.vision.vision)(onResult,options)
      if(h?.platform==='native'&&h.vision)return options.video||options.preview?invalid(cap,h.platform,'原生请使用已授权的帧源。'):n(h.vision.vision)(onResult,options)
      return missing(cap,h?.platform??'UNBOUND')
    }
  }
  const vision={
    detectHand:once('detectHand',e=>e.detectHand,e=>e.detectHand),detectGesture:once('detectGesture',e=>e.detectGesture,e=>e.detectGesture),
    detectFace:once('detectFace',e=>e.detectFace,e=>e.detectFace),getFaceLandmarks:once('getFaceLandmarks',e=>e.getFaceLandmarks,e=>e.getFaceLandmarks),
    detectPose:once('detectPose',e=>e.detectPose,e=>e.detectPose),detectObject:once('detectObject',e=>e.detectObject,e=>e.detectObject),
    segment:once('segment',e=>e.segment,e=>e.segment),embed:once('embed',e=>e.embed,e=>e.embed),
    trackHand:track('trackHand',e=>e.trackHand,e=>e.trackHand),trackGesture:track('trackGesture',e=>e.trackGesture,e=>e.trackGesture),
    trackFace:track('trackFace',e=>e.trackFace,e=>e.trackFace),trackFaceLandmarks:track('trackFaceLandmarks',e=>e.trackFaceLandmarks,e=>e.trackFaceLandmarks),
    trackPose:track('trackPose',e=>e.trackPose,e=>e.trackPose),trackObject:track('trackObject',e=>e.trackObject,e=>e.trackObject),
    classify(image:Image,options?:{model?:string}){
      const h=host,cap='vision.classify'
      if(h?.platform==='h5'&&h.classifier)return image instanceof Uint8Array?invalid(cap,h.platform,'H5 请传入已解码的图片、视频或画布。'):h.classifier.vision.classify(image,options)
      if(h?.platform==='native'&&h.classifier)return image instanceof Uint8Array?h.classifier.vision.classify(image,options):invalid(cap,h.platform,'原生请传入 JPEG / PNG 字节。')
      return missing(cap,h?.platform??'UNBOUND')
    },
  }
  const language=()=>host&&host.platform!=='weapp'?host.language:undefined
  const nlp={classify:(text:string)=>language()?.nlp.classify(text)??missing('nlp.classify',host?.platform??'UNBOUND'),
    embed:(text:string)=>language()?.nlp.embed(text)??missing('nlp.embed',host?.platform??'UNBOUND')}
  const audio={classify:(pcm:PCM)=>language()?.audio.classify(pcm)??missing('audio.classify',host?.platform??'UNBOUND')}
  const voice=()=>host?.platform==='h5'?host.language?.speech:host?.platform==='native'?host.speech:undefined
  const speech={recognize:(pcm:PCM)=>voice()?.recognize(pcm)??missing('speech.recognize',host?.platform??'UNBOUND'),
    synthesize:(text:string)=>voice()?.synthesize(text)??missing('speech.synthesize',host?.platform??'UNBOUND')}
  const models={
    /** 已装配的推理模型显示实际状态；仅登记到离线仓库的标作 registered，而不是 ready。 */
    getAll:()=>{
      const h=host
      const active=h&&h.platform!=='weapp'?[...(h.vision?.models.getAll()??[]),...(h.classifier?.models.getAll()??[]),...(h.language?.models.getAll()??[])]:[]
      const known=new Set(active.map(x=>JSON.stringify([x.id,x.version])))
      const registered=(h?.assets?.getAll()??[]).filter(x=>!known.has(JSON.stringify([x.id,x.version])))
      return [...active,...registered.map(x=>({...x,state:'registered' as const}))]
    },
    async preload(key:Key):AsyncResult<void>{
      const h=host;let p:AsyncResult<void>|undefined
      if(h&&h.platform!=='weapp'){
        if(key==='classifier')p=h.classifier?.models.preload()
        else if(key==='audio'||key==='text'||key==='textEmbed')p=h.language?.models.preload(key)
        else if(key==='asr'||key==='tts'){if(h.platform==='h5')p=h.language?.models.preload(key)}
        else if(visionKeys.has(key))p=h.vision?.models.preload(key)
        else return invalid('ai.models.preload',h.platform,'未知的任务名称。')
      }
      return p??missing('ai.models.preload',h?.platform??'UNBOUND')
    },
    /** 可选资产仓库只保存经过校验的模型，不保存输入或推理结果。注册返回可传给引擎的缓存加载器。 */
    register(asset:ModelAsset):Result<ModelAsset>{
      if(!host?.assets)return capabilityFailure('ai.models.register',host?.platform??'UNBOUND','unsupported','尚未绑定离线模型仓库。')
      try{return {ok:true,value:host.assets.register(asset)}}catch{return capabilityFailure('ai.models.register',host.platform,'unavailable','模型元数据无效或与已注册版本冲突。')}
    },
    download:(id:string,options?:Parameters<AssetStore['download']>[1])=>host?.assets?.download(id,options)??missing('ai.models.download',host?.platform??'UNBOUND'),
    async remove(id:string):AsyncResult<boolean>{
      const h=host
      if(!h?.assets)return missing('ai.models.remove',h?.platform??'UNBOUND')
      try{return {ok:true,value:await h.assets.remove(id)}}catch{return capabilityFailure('ai.models.remove',h.platform,'execution_failed','无法移除该模型。')}
    },
    /** 默认仅释放内存，明确指定 persistent 才会同时删除此应用的离线缓存。 */
    async clearCache(options:{persistent?:boolean}={}):AsyncResult<void>{
      const h=host
      if(!h||h.platform==='weapp'&&!h.assets)return missing('ai.models.clearCache',h?.platform??'UNBOUND')
      try{
        // 先核对请求的磁盘能力，避免要求清磁盘时只清了引擎却报告成功。
        if(options.persistent&&(!h.assets||h.assets.isSupported?.()===false))
          return missing('ai.models.clearCache',h.platform,'当前宿主未提供可用的离线模型仓库。')
        if(h.platform!=='weapp'){
          const values=await Promise.all([h.vision?.models.clearCache(),h.classifier?.models.clearCache(),h.language?.models.clearCache(),
            h.platform==='native'?h.speech?.release():undefined])
          for(const result of values)if(result&&!result.ok)return result
        }
        // 支持的缓存不存在本来就是空；幂等清理成功，不把 false 当作删除失败。
        if(options.persistent)await h.assets!.clearCache()
        return {ok:true,value:undefined}
      }catch{return capabilityFailure('ai.models.clearCache',h.platform,'execution_failed','无法完成清理。')}
    },
  }
  const extra=createExtras(()=>host?.extras,()=>host?.platform??'UNBOUND',(source,options)=>vision.segment(source,options))
  const gateway=createGateway(()=>host?.extras,()=>host?.platform??'UNBOUND')
  return {configure,vision,nlp,audio:{...audio,denoise:extra.denoise},speech,models,ocr:extra.ocr,document:extra.document,imageAI:extra.imageAI,...gateway}
}
export const ai=createAIWorkspace()
export const {vision,speech,nlp,ocr,document:documentScanner}=ai
export {documentScanner as document}
