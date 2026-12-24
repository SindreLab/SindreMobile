import { capabilityFailure, type Result } from '../../platform/capability.ts'

export type SpeechAccess='ready'|'permission_required'|'permission_denied'|'unavailable'|'unsupported'
export type SpeechOperation='recognize'|'synthesize'
export interface SpeechBridge {
  access(kind:SpeechOperation,language:string):Promise<SpeechAccess>
  requestAccess():Promise<SpeechAccess>
  requiresMetricsConsent():boolean
  recognize(id:string,audio:Uint8Array,rate:number,language:string):Promise<{text:string;segments:{text:string;startMs:number;endMs:number}[]}>
  synthesize(id:string,text:string,language:string):Promise<{pcm:Uint8Array;sampleRateHz:number}>
  cancel(id:string):Promise<void>
  release():Promise<void>
}
type PCM={samples:Float32Array;sampleRate:number}
type Request={language?:string;signal?:AbortSignal}
type Synthesis={samples:Float32Array;sampleRateHz:number}
type Transcript=Awaited<ReturnType<SpeechBridge['recognize']>>
export interface SpeechOptions { language?:string; allowsUsageMetrics?:()=>boolean }
let next=0
const failure=<T>(op:string,why:'unsupported'|'unavailable'|'permission_denied'|'execution_failed'|'cancelled',message:string):Result<T>=>capabilityFailure('speech.'+op,'EXPO',why,message)
const validLanguage=(s:string)=>s===''||/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/i.test(s)

/** 原生离线语音：只处理传入的单声道 PCM 或文字，从不自动启用麦克风和网络识别。 */
export function bindNativeSpeech(resolve:()=>SpeechBridge|null,options:SpeechOptions={}){
  const allowed=(b:SpeechBridge)=>!b.requiresMetricsConsent()||options.allowsUsageMetrics?.()===true
  const running=new Set<AbortController>()
  async function run<T>(op:SpeechOperation,request:Request,work:(m:SpeechBridge,id:string,lang:string)=>Promise<T>):Promise<Result<T>>{
    const lang=request.language??options.language??''
    if(!validLanguage(lang))return failure(op,'unavailable','请使用 BCP-47 语言代码，例如 zh-CN。')
    const m=resolve()
    if(!m)return failure(op,'unsupported','当前宿主未选装原生离线语音。')
    if(!allowed(m))return failure(op,'permission_denied','需要宿主确认此 SDK 的使用指标设置。')
    const id='speech-'+(++next),control=new AbortController()
    const abort=()=>control.abort()
    running.add(control);request.signal?.addEventListener('abort',abort,{once:true});if(request.signal?.aborted)abort()
    let cancelListener:(()=>void)|undefined
    try{
      const aborted=new Promise<Result<T>>(yes=>{cancelListener=()=>{
        void m.cancel(id).catch(()=>{});yes(failure(op,'cancelled','语音操作已取消。'))
      };control.signal.addEventListener('abort',cancelListener,{once:true});if(control.signal.aborted)cancelListener()})
      const invoke=async():Promise<Result<T>>=>{
        if(control.signal.aborted)return failure(op,'cancelled','语音操作已取消。')
        const status=await m.access(op,lang)
        if(control.signal.aborted)return failure(op,'cancelled','语音操作已取消。')
        if(status!=='ready')return status.startsWith('permission')?failure(op,'permission_denied','请先在用户操作中请求语音识别授权。'):
          failure(op,status==='unsupported'?'unsupported':'unavailable','此设备缺少所选语言或离线模型。')
        if(!allowed(m))return failure(op,'permission_denied','使用授权已撤销。')
        return {ok:true,value:await work(m,id,lang)}
      }
      return await Promise.race([aborted,invoke()])
    }catch{return failure(op,'execution_failed','本地语音执行失败或已有同类任务在运行。')}
    finally{running.delete(control);request.signal?.removeEventListener('abort',abort);if(cancelListener)control.signal.removeEventListener('abort',cancelListener)}
  }
  return {
    getAccess:async(kind:SpeechOperation,language=options.language??''):Promise<SpeechAccess>=>{
      try{const b=resolve();if(!b)return 'unsupported';if(!allowed(b))return 'permission_denied';return validLanguage(language)?await b.access(kind,language):'unavailable'}catch{return 'unavailable'}
    },
    // 由调用方在明确的点击操作中使用；查询及识别本身不会弹授权窗口。
    requestAccess:async():Promise<SpeechAccess>=>{try{const b=resolve();return b?(allowed(b)?await b.requestAccess():'permission_denied'):'unsupported'}catch{return 'unavailable'}},
    recognize:(p:PCM,request:Request={}):Promise<Result<Transcript>>=>{
      if(!p||!(p.samples instanceof Float32Array)||!Number.isInteger(p.sampleRate)||p.sampleRate<8000||p.sampleRate>48000||!p.samples.length||p.samples.length>p.sampleRate*60||!p.samples.every(x=>Number.isFinite(x)&&Math.abs(x)<=1))
        return Promise.resolve(failure('recognize','unavailable','请提供不超过 60 秒的单声道 PCM，采样率 8–48 kHz。'))
      return run('recognize',request,(b,id,lang)=>{const bytes=new Uint8Array(p.samples.length*4),v=new DataView(bytes.buffer);for(let i=0;i<p.samples.length;i++)v.setFloat32(4*i,p.samples[i],true);return b.recognize(id,bytes,p.sampleRate,lang)})
    },
    synthesize:(text:string,request:Request={}):Promise<Result<Synthesis>>=>{
      if(typeof text!=='string'||!text.trim()||text.length>2048)return Promise.resolve(failure('synthesize','unavailable','请提供 1–2048 个字符。'))
      return run('synthesize',request,async(b,id,lang)=>{const {pcm,sampleRateHz}=await b.synthesize(id,text,lang)
        if(!(pcm instanceof Uint8Array)||!pcm.length||pcm.length%4||pcm.length>32*1024*1024||!Number.isSafeInteger(sampleRateHz)||sampleRateHz<8000||sampleRateHz>192000)throw Error('invalid native audio')
        const v=new DataView(pcm.buffer,pcm.byteOffset,pcm.byteLength),samples=new Float32Array(pcm.length/4)
        for(let i=0;i<samples.length;i++){const f=v.getFloat32(i*4,true);if(!Number.isFinite(f))throw Error('invalid sample');samples[i]=f}
        return {samples,sampleRateHz}})
    },
    release:async()=>{for(const a of running)a.abort();const b=resolve();if(b)await b.release()},
  }
}
