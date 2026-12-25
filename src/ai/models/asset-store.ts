import type {ModelAsset} from '../index.ts'
import {capabilityFailure, type Result} from '../../platform/capability.ts'

type Progress=(loaded:number,total:number)=>void
export interface ModelCache {
  get(asset:ModelAsset,signal:AbortSignal):Promise<Uint8Array|undefined>
  put(asset:ModelAsset,bytes:Uint8Array):Promise<void>
  remove(asset:ModelAsset):Promise<boolean>
}
/** Web 与原生共用同一份模型版本、校验、取消和持久化规则；磁盘适配器只管理自己的命名空间。 */
export function buildAssetStore(platform:string,supported:()=>boolean,digest:(a:ModelAsset,b:Uint8Array)=>Promise<void>,storage:ModelCache,clearDisk:()=>Promise<boolean>){
  const registered=new Map<string,ModelAsset>();let epoch=0,tail:Promise<unknown>=Promise.resolve()
  const serial=<T>(op:()=>Promise<T>)=>{const next=tail.then(op,op);tail=next.catch(()=>{});return next}
  function register(source:ModelAsset):ModelAsset{
    const a={...source}
    if(!a.id?.trim()||!a.version?.trim()||!a.license?.trim()||typeof a.load!=='function'||!Number.isSafeInteger(a.size)||a.size<1||a.size>268435456||!/^[a-f0-9]{64}$/i.test(a.sha256))throw TypeError('模型元数据无效或大于 256 MiB。')
    const previous=registered.get(a.id)
    if(previous&&(previous.version!==a.version||previous.sha256.toLowerCase()!==a.sha256.toLowerCase()||previous.size!==a.size))throw Error('请先移除旧模型再注册新版本。')
    registered.set(a.id,a)
    return {...a,async load(signal,progress){
      if(signal.aborted)throw Error('cancelled')
      let cached:Uint8Array|undefined
      if(supported())try{cached=await storage.get(a,signal)}catch{if(signal.aborted)throw Error('cancelled')}
      if(signal.aborted)throw Error('cancelled')
      if(cached){progress?.(cached.length,cached.length);return cached}
      return a.load(signal,progress)
    }}
  }
  async function download(id:string,options:{signal?:AbortSignal;onProgress?:Progress}={}):Promise<Result<{bytes:number;cached:boolean}>>{
    const a=registered.get(id),signal=options.signal??new AbortController().signal,generation=epoch
    const error=(r:'unsupported'|'cancelled'|'unavailable'|'execution_failed',m:string)=>capabilityFailure<{bytes:number;cached:boolean}>('ai.models.download',platform,r,m)
    if(!a)return error('unavailable','模型未注册。')
    const stale=()=>signal.aborted||epoch!==generation||registered.get(id)!==a
    if(!supported())return error('unsupported','此环境不支持离线模型存储。')
    if(stale())return error('cancelled','下载已取消。')
    try{
      let cached:Uint8Array|undefined
      try{cached=await storage.get(a,signal)}catch{if(stale())throw Error('cancelled')}
      if(stale())throw Error('cancelled')
      if(cached){options.onProgress?.(a.size,a.size);return {ok:true,value:{bytes:a.size,cached:true}}}
      options.onProgress?.(0,a.size)
      const b=await a.load(signal,options.onProgress);if(stale())throw Error('cancelled')
      await digest(a,b)
      await serial(async()=>{if(stale())throw Error('cancelled');await storage.put(a,b)})
      options.onProgress?.(a.size,a.size);return {ok:true,value:{bytes:a.size,cached:false}}
    }catch{return stale()?error('cancelled','下载已取消。'):error('execution_failed','下载、校验或离线存储失败；未更改其他模型。')}
  }
  async function remove(id:string){const a=registered.get(id);if(!a)return false
    registered.delete(id);return supported()?serial(()=>storage.remove(a)):false}
  return {isSupported:supported,register,download,remove,getAll:()=>[...registered.values()].map(({id,version,sha256,size,license})=>({id,version,sha256,size,license})),
    clearCache:async()=>{epoch++;return supported()?serial(clearDisk):false}}
}
