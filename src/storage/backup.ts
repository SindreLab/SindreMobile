import {capabilityFailure,type Result} from '../platform/capability.ts'
import {jsonCodec,type StorageValue} from './core.ts'
type Backup={version:1;entries:[string,StorageValue][]}
type Store={get(key:string):Promise<Result<StorageValue|undefined>>;set(key:string,val:StorageValue):Promise<Result<void>>;remove(key:string):Promise<Result<void>>}
const fail=(op:string,why:'unavailable'|'execution_failed',msg:string)=>capabilityFailure<never>('storage.'+op,'LOCAL',why,msg)
/** 只访问调用方明确选中的普通键；不会列举、导出、覆盖 SecureStore。 */
export function addBackup<S extends Store>(storage:S){
  let working=false
  const validate=(data:Backup)=>data.version===1&&Array.isArray(data.entries)&&data.entries.length<=512&&new Set(data.entries.map(x=>x[0])).size===data.entries.length&&data.entries.every(e=>Array.isArray(e)&&e.length===2&&typeof e[0]==='string'&&!!e[0].trim())&&jsonCodec.encode(data as unknown as StorageValue).length<=4*1024*1024
  return Object.assign(storage,{
    async backup(keys:readonly string[]):Promise<Result<Backup>> {
      if(working||!Array.isArray(keys)||keys.length>512||keys.some(k=>typeof k!=='string'||!k.trim()))return fail('backup','unavailable','请指定要导出的普通存储键，最多 512 项。')
      working=true
      try{const entries:Backup['entries']=[];for(const k of new Set(keys)){const x=await storage.get(k);if(!x.ok)return x;if(x.value!==undefined)entries.push([k,x.value])}
        const data:Backup={version:1,entries};return validate(data)?{ok:true,value:data}:fail('backup','unavailable','备份太大或格式不符。')
      }catch{return fail('backup','execution_failed','无法生成备份。')}finally{working=false}
    },
    async restore(data:Backup,options:{replace?:boolean}={}):Promise<Result<{restored:number}>>{
      if(working)return fail('restore','unavailable','已有备份操作。')
      try{data=JSON.parse(jsonCodec.encode(data as unknown as StorageValue)) as Backup;if(!validate(data))return fail('restore','unavailable','备份格式不正确。')}catch{return fail('restore','unavailable','备份格式不正确。')}
      working=true
      const previous=new Map<string,StorageValue|undefined>(),modified:string[]=[]
      try{
        for(const [k] of data.entries){const r=await storage.get(k);if(!r.ok)return r;if(!options.replace&&r.value!==undefined)return fail('restore','unavailable','备份包含已有键，请显式允许替换。');previous.set(k,r.value)}
        for(const [k,v] of data.entries){modified.push(k);const r=await storage.set(k,v);if(!r.ok)throw Error('write failed')}
        return {ok:true,value:{restored:modified.length}}
      }catch{let rollbackOK=true;for(const k of modified.reverse()){try{const v=previous.get(k);const r=v===undefined?await storage.remove(k):await storage.set(k,v);rollbackOK&&=r.ok}catch{rollbackOK=false}}
        return fail('restore','execution_failed',rollbackOK?'恢复失败，已回滚本次写入。':'恢复失败且回滚不完整；请重新核对目标键。')
      }finally{working=false}
    },
  })
}
export type {Backup}
