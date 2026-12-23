import type {ModelAsset} from '../index.ts'
import {capabilityFailure, type Result} from '../../platform/capability.ts'

type Progress=(loaded:number,total:number)=>void
export interface ModelCache {
  get(asset:ModelAsset,signal:AbortSignal):Promise<Uint8Array|undefined>
  put(asset:ModelAsset,bytes:Uint8Array):Promise<void>
  remove(asset:ModelAsset):Promise<boolean>
}
const cacheName='sindremobile-ai-models-v1'
/** 仅保存显式下载且验过大小和摘要的模型，不缓存图像、音频或识别结果。 */
export function createWebModelStore() {
  const registered=new Map<string,ModelAsset>()
  const key=(a:ModelAsset)=>new URL('/.sindremobile/models/'+[a.id,a.version,a.sha256.toLowerCase()].map(encodeURIComponent).join('/'),location.origin).href
  const supported=()=>typeof caches!=='undefined'&&typeof location!=='undefined'&&!!globalThis.crypto?.subtle
  async function digest(a:ModelAsset,b:Uint8Array){if(b.length!==a.size)throw Error('length')
    const d=new Uint8Array(await crypto.subtle.digest('SHA-256',Uint8Array.from(b)))
    if(Array.from(d,x=>x.toString(16).padStart(2,'0')).join('')!==a.sha256.toLowerCase())throw Error('integrity')}
  const storage:ModelCache={
    async get(a,signal){if(!supported())return
      const bucket=await caches.open(cacheName),r=await bucket.match(key(a))
      if(signal.aborted)throw Error('cancelled')
      if(!r)return
      if(!r.body||Number(r.headers.get('content-length'))!==a.size){await bucket.delete(key(a));return}
      const bytes=new Uint8Array(a.size),reader=r.body.getReader();let n=0
      try {while(true){if(signal.aborted)throw Error('cancelled');const next=await reader.read();if(next.done)break
        if(next.value.length>bytes.length-n)throw Error('size');bytes.set(next.value,n);n+=next.value.length}
        if(n!==a.size)throw Error('size');await digest(a,bytes);return bytes
      }catch(error){await reader.cancel().catch(()=>{});if(!signal.aborted)await bucket.delete(key(a));throw error}
      finally{reader.releaseLock()}},
    async put(a,b){await digest(a,b);const bucket=await caches.open(cacheName);await bucket.put(key(a),new Response(Uint8Array.from(b),{
      headers:{'content-length':String(a.size),'content-type':'application/octet-stream'}}))},
    async remove(a){return supported()?(await caches.open(cacheName)).delete(key(a)):false},
  }
  function register(a:ModelAsset):ModelAsset{
    if(!a.id?.trim() || !a.version?.trim() || !a.license?.trim() || !Number.isSafeInteger(a.size)||a.size<1||a.size>268435456||!/^[a-f0-9]{64}$/i.test(a.sha256))throw TypeError('模型元数据无效或大于 256 MiB。')
    const previous=registered.get(a.id)
    if(previous&&(previous.version!==a.version||previous.sha256.toLowerCase()!==a.sha256.toLowerCase()))throw Error('请先移除旧模型再注册新版本。')
    registered.set(a.id,{...a})
    return {...a,async load(signal,progress){let cached:Uint8Array|undefined
      try{cached=await storage.get(a,signal)}catch{if(signal.aborted)throw Error('cancelled')}
      if(cached){progress?.(cached.length,cached.length);return cached}
      return a.load(signal,progress)}}
  }
  async function download(id:string,options:{signal?:AbortSignal;onProgress?:Progress}={}):Promise<Result<{bytes:number;cached:boolean}>>{
    const a=registered.get(id),signal=options.signal??new AbortController().signal
    const error=(r:'unsupported'|'cancelled'|'unavailable'|'execution_failed',m:string)=>capabilityFailure<{bytes:number;cached:boolean}>('ai.models.download','H5',r,m)
    if(!a)return error('unavailable','模型未注册。')
    if(!supported())return error('unsupported','此环境不支持离线模型存储。')
    if(signal.aborted)return error('cancelled','下载已取消。')
    try{
      let cached:Uint8Array|undefined
      try{cached=await storage.get(a,signal)}catch{if(signal.aborted)throw Error('cancelled')}
      if(cached){options.onProgress?.(a.size,a.size);return {ok:true,value:{bytes:a.size,cached:true}}}
      options.onProgress?.(0,a.size)
      const b=await a.load(signal,options.onProgress);if(signal.aborted)throw Error('cancelled')
      await digest(a,b);if(signal.aborted)throw Error('cancelled')
      // Cache.put is atomic; a cancellation after commit is not reported as a failed download.
      await storage.put(a,b);options.onProgress?.(a.size,a.size)
      return {ok:true,value:{bytes:a.size,cached:false}}
    }catch{return signal.aborted?error('cancelled','下载已取消。'):error('execution_failed','下载、校验或离线存储失败；未更改其他模型。')}
  }
  async function remove(id:string){const a=registered.get(id);if(!a)return false;const removed=await storage.remove(a);registered.delete(id);return removed}
  return {register,download,remove,getAll:()=>[...registered.values()].map(({id,version,sha256,size,license})=>({id,version,sha256,size,license})),
    clearCache:async()=>supported()?caches.delete(cacheName):false}
}
