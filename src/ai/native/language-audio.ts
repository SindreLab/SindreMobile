import {createAI, type ModelAsset, type ClassHead} from '../index.ts'
import {cards,getModelSource} from '../models/catalog.ts'
import {capabilityFailure, type Result} from '../../platform/capability.ts'

type Kind='audio'|'text'|'textEmbed'
type AudioInput={samples:Float32Array;sampleRate:number}
type Classes={timestampMs?:number;classifications:ClassHead[]}
type Embedding={embeddings:{headIndex:number;headName:string;floatEmbedding:number[]}[]}
type Outputs={audio:Classes[];text:Classes;textEmbed:Embedding}
type Inputs={audio:AudioInput;text:string;textEmbed:string}
export interface NativeLanguageBridge {
  supported():boolean
  readModel(name:string):Promise<Uint8Array>
  sha256(bytes:Uint8Array):Promise<string>
  openTask(kind:Kind,bytes:Uint8Array):Promise<string>
  runText(id:string,text:string):Promise<unknown>
  runAudio(id:string,pcm:Uint8Array,sampleRate:number):Promise<unknown>
  close(id:string):Promise<void>
}
export interface NativeLanguageOptions {
  allowsUsageMetrics?:()=>boolean
  models?:Partial<Record<Kind,ModelAsset>>
}
const reason=(cap:string,msg:string)=>capabilityFailure<never>(cap,'EXPO','unavailable',msg)
function validPCM(input:AudioInput){
  if(!input||!(input.samples instanceof Float32Array)||!Number.isInteger(input.sampleRate)||input.sampleRate<8000||input.sampleRate>192000||
    !input.samples.length||input.samples.length>120*input.sampleRate||input.samples.byteLength>16*1024*1024||
    !input.samples.every(x=>Number.isFinite(x)&&Math.abs(x)<=1))return false
  return true
}
function pcm(input:AudioInput){
  const out=new Uint8Array(input.samples.length*4),view=new DataView(out.buffer)
  for(let i=0;i<input.samples.length;i++)view.setFloat32(i*4,input.samples[i],true)
  return out
}
/** 只复用调用方已取得的文本或 PCM；不启动麦克风，不把正文或音频写入文件。 */
export function bindNativeLanguageAudio(resolve:()=>NativeLanguageBridge|null,options:NativeLanguageOptions={}){
  const permitted=()=>options.allowsUsageMetrics?.()===true
  const bridge=()=>{const m=resolve();if(!m||!permitted())throw Error('native unavailable');return m}
  function task<K extends Kind>(key:K,capability:string){
    const {size,sha256,file}=getModelSource(key)
    return createAI<Inputs[K],Outputs[K]>({capability,models:[options.models?.[key]??{
        id:key,version:'google-v1',size,sha256,license:'https://developers.google.com/edge/mediapipe/solutions/'+cards[key]+'#models',
        load:()=>bridge().readModel(file)}],digest:b=>bridge().sha256(b),backend:{name:'EXPO',
      available(){return !resolve()?.supported()?false:permitted()||{reason:'permission_denied',message:'尚未同意本地 SDK 的使用指标说明。'}},
      async open(bytes,signal){if(signal.aborted)throw Error('cancelled');const b=bridge(),id=await b.openTask(key,bytes)
        return {async classify(input){if(!permitted())throw Error('consent revoked')
          if(key==='audio'){const p=input as AudioInput, data=pcm(p);return await b.runAudio(id,data,p.sampleRate) as Outputs[K]}
          return await b.runText(id,input as string) as Outputs[K]},close:()=>b.close(id)}
      }}})
  }
  const audio=task('audio','audio.classify'),text=task('text','nlp.classify'),embed=task('textEmbed','nlp.embed')
  const ops={audio,text,textEmbed:embed}
  const valid=(s:string)=>typeof s==='string'&&!!s.trim()&&s.length<=32768
  return {nlp:{classify:(s:string):Promise<Result<Classes>>=>valid(s)?text.vision.classify(s):Promise.resolve(reason('nlp.classify','文本不能为空，且最多 32768 个字符。')),
    embed:(s:string):Promise<Result<Embedding>>=>valid(s)?embed.vision.classify(s):Promise.resolve(reason('nlp.embed','文本不能为空，且最多 32768 个字符。'))},
    audio:{classify:(p:AudioInput):Promise<Result<Classes[]>>=>{
      if(!validPCM(p))return Promise.resolve(reason('audio.classify','需要 8–192 kHz、最多 120 秒的有限单声道 PCM。'))
      return audio.vision.classify(p)}},
    models:{preload:(key:Kind)=>ops[key].models.preload(),getAll:()=>Object.values(ops).map(x=>x.models.getAll()[0]),
      clearCache:async()=>{const results=await Promise.all(Object.values(ops).map(x=>x.models.clearCache()));return results.find(r=>!r.ok)??{ok:true as const,value:undefined}}}}
}
