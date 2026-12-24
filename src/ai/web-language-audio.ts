import { createAI, type ClassHead, type ModelAsset } from './index.ts'
import { assetURL, hasLocalConnectionPolicy } from './mediapipe-web.ts'
import { presetModel } from './vision/presets.ts'
import { capabilityFailure, type Result } from '../platform/capability.ts'

type Files={wasmLoaderPath:string;wasmBinaryPath:string}
type Opts={baseOptions:{modelAssetBuffer:Uint8Array};[k:string]:unknown}
type Constructor<T>={createFromOptions(files:Files,options:Opts):Promise<T & {close():void}>}
type Classification={classifications:ClassHead[];timestampMs?:number}
type Embeddings={embeddings:{headIndex:number;headName:string;floatEmbedding?:number[];quantizedEmbedding?:Uint8Array}[]}
type Transcript={text:string;segments:unknown[]}
type Synthesis={samples:Float32Array;sampleRateHz:number}
export interface GoogleAudioSDK {
  FilesetResolver:{forAudioTasks(root:string):Promise<Files>}
  AudioClassifier:Constructor<{classify(samples:Float32Array,sampleRate:number):Classification[]}>
  AudioTranscriber:Constructor<{transcribe(samples:Float32Array,endOfStream:boolean):Promise<Transcript>}>
  TextToSpeech:Constructor<{synthesize(text:string):Promise<Synthesis>}>
}
export interface GoogleTextSDK {
  FilesetResolver:{forTextTasks(root:string):Promise<Files>}
  TextClassifier:Constructor<{classify(text:string):Classification}>
  TextEmbedder:Constructor<{embed(text:string):Embeddings}>
}
type SpeechModels={asr?:ModelAsset;tts?:ModelAsset}
type PCM={samples:Float32Array;sampleRate:number}
function validAudio(p:PCM) {
  return p && p.samples instanceof Float32Array && p.samples.length > 0 &&
    Number.isInteger(p.sampleRate) && p.sampleRate>=8000 && p.sampleRate<=192000 &&
    p.samples.length <= 120*p.sampleRate && p.samples.every(x => Number.isFinite(x)&&Math.abs(x)<=1)
}
const validText=(s:string)=>typeof s==='string'&&!!s.trim()&&s.length<=32768
const invalid=<O>(name:string, message:string):Promise<Result<O>>=>Promise.resolve(capabilityFailure(name,'H5','unavailable',message))
function attach<I,O>(name:string, asset:ModelAsset|undefined, installed:boolean,
    open:(b:Uint8Array,signal:AbortSignal)=>Promise<{classify:(x:I)=>O|Promise<O>;close:()=>void}>){
  return createAI<I,O>({capability:name,models:asset?[asset]:[],backend:{name:'H5',
    available(){
      if(!installed||typeof document==='undefined'||typeof location==='undefined'||!globalThis.crypto?.subtle||typeof WebAssembly==='undefined')return false
      return hasLocalConnectionPolicy()||{reason:'unavailable',message:"请先在独立同源页面设置 connect-src 'self' 策略。"}
    },open}})
}
/** 按需设置官方模块加载器。所有输入只在本端处理，无麦克风请求、音频上传或云识别回退。 */
export function createWebLanguageAudio(config:{
  audioSDK?:()=>Promise<GoogleAudioSDK>;textSDK?:()=>Promise<GoogleTextSDK>
  audioWasmRoot?:string;textWasmRoot?:string;modelRoot?:string
  audioModel?:ModelAsset;textModel?:ModelAsset;embeddingModel?:ModelAsset;speechModels?:SpeechModels
  speechLanguage?:string;speechRateHz?:number
}={}){
  const {modelRoot='/models',audioWasmRoot='/mediapipe/audio-wasm',textWasmRoot='/mediapipe/text-wasm',speechRateHz=16000}=config
  let audioReady:Promise<[GoogleAudioSDK,Files]>|undefined,textReady:Promise<[GoogleTextSDK,Files]>|undefined
  const audio=()=>audioReady??=(async():Promise<[GoogleAudioSDK,Files]>=>{
    const sdk=await config.audioSDK!();return [sdk,await sdk.FilesetResolver.forAudioTasks(assetURL(audioWasmRoot))]
  })().catch(e=>{audioReady=undefined;throw e})
  const text=()=>textReady??=(async():Promise<[GoogleTextSDK,Files]>=>{
    const sdk=await config.textSDK!();return [sdk,await sdk.FilesetResolver.forTextTasks(assetURL(textWasmRoot))]
  })().catch(e=>{textReady=undefined;throw e})
  const guard=(signal:AbortSignal)=>{if(signal.aborted)throw Error('cancelled')}
  const a=attach<PCM,Classification[]>('audio.classify',config.audioModel??presetModel('audio',modelRoot),!!config.audioSDK,async(b,s)=>{
    const [sdk,files]=await audio();guard(s);const task=await sdk.AudioClassifier.createFromOptions(files,{baseOptions:{modelAssetBuffer:b},maxResults:5})
    return {classify:p=>task.classify(p.samples,p.sampleRate),close:()=>task.close()}
  })
  const c=attach<string,Classification>('nlp.classify',config.textModel??presetModel('text',modelRoot),!!config.textSDK,async(b,s)=>{
    const [sdk,files]=await text();guard(s);const task=await sdk.TextClassifier.createFromOptions(files,{baseOptions:{modelAssetBuffer:b},maxResults:5})
    return {classify:t=>task.classify(t),close:()=>task.close()}
  })
  const e=attach<string,Embeddings>('nlp.embed',config.embeddingModel??presetModel('textEmbed',modelRoot),!!config.textSDK,async(b,s)=>{
    const [sdk,files]=await text();guard(s);const task=await sdk.TextEmbedder.createFromOptions(files,{baseOptions:{modelAssetBuffer:b}})
    return {classify:t=>task.embed(t),close:()=>task.close()}
  })
  const asr=attach<PCM,Transcript>('speech.recognize',config.speechModels?.asr,!!config.audioSDK,async(b,s)=>{
    const [sdk,files]=await audio();guard(s);const task=await sdk.AudioTranscriber.createFromOptions(files,{baseOptions:{modelAssetBuffer:b},
      sampleRateHz:speechRateHz,...(config.speechLanguage?{language:config.speechLanguage}:{})})
    return {classify:p=>task.transcribe(p.samples,true),close:()=>task.close()}
  })
  const tts=attach<string,Synthesis>('speech.synthesize',config.speechModels?.tts,!!config.audioSDK,async(b,s)=>{
    const [sdk,files]=await audio();guard(s);const task=await sdk.TextToSpeech.createFromOptions(files,{baseOptions:{modelAssetBuffer:b}})
    return {classify:t=>task.synthesize(t),close:()=>task.close()}
  })
  const tasks={audio:a,text:c,textEmbed:e,asr,tts}
  return {
    audio:{classify:(pcm:PCM)=>validAudio(pcm)?a.vision.classify(pcm):invalid<Classification[]>('audio.classify','请提供标准化、至多两分钟的单声道 PCM。')},
    nlp:{classify:(input:string)=>validText(input)?c.vision.classify(input):invalid<Classification>('nlp.classify','请输入非空文本（不超过 32768 个字符）。'),
      embed:(input:string)=>validText(input)?e.vision.classify(input):invalid<Embeddings>('nlp.embed','请输入非空文本（不超过 32768 个字符）。')},
    speech:{recognize:(pcm:PCM)=>validAudio(pcm)&&pcm.sampleRate===speechRateHz?asr.vision.classify(pcm):
      invalid<Transcript>('speech.recognize','请提供与模型采样率相符的单声道 PCM。'),
      synthesize:(input:string)=>validText(input)?tts.vision.classify(input):invalid<Synthesis>('speech.synthesize','请输入非空文本（不超过 32768 个字符）。')},
    models:{getAll:()=>Object.values(tasks).flatMap(x=>x.models.getAll()),preload:(key:keyof typeof tasks)=>tasks[key].models.preload(),
      clearCache:async()=>{await Promise.all(Object.values(tasks).map(t=>t.models.clearCache()))}},
  }
}
