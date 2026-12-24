import {requireOptionalNativeModule} from 'expo'
import {Directory,File,Paths} from 'expo-file-system'
import type {ModelAsset} from '../index.ts'
import {buildAssetStore,type ModelCache} from './asset-store.ts'
type Hasher={sha256:(bytes:Uint8Array)=>Promise<string>}
let sequence=0
/** 只持久化显式下载、校验合格的模型；默认用已选装的 Tasks 摘要接口，不强加新的加密库。 */
export function createNativeModelStore(options:{sha256?:Hasher['sha256']}={}){
  const hasher=()=>{if(options.sha256)return options.sha256
    for(const name of ['SindreMediaPipe','SindreMediaPipeLanguage']){const m=requireOptionalNativeModule<Hasher>(name);if(m&&typeof m.sha256==='function')return (b:Uint8Array)=>m.sha256(b)}
    return undefined}
  const dir=()=>new Directory(Paths.cache,'sindremobile-ai-models-v1')
  const hash=async(bytes:Uint8Array)=>{const fn=hasher();if(!fn)throw Error('unsupported');const value=(await fn(bytes)).toLowerCase();if(!/^[a-f0-9]{64}$/.test(value))throw Error('invalid digest');return value}
  const target=async(a:ModelAsset)=>new File(dir(),await hash(new TextEncoder().encode(JSON.stringify([a.id,a.version,a.sha256.toLowerCase()])))+'.model')
  async function verify(a:ModelAsset,b:Uint8Array){if(!(b instanceof Uint8Array)||b.length!==a.size||await hash(b)!==a.sha256.toLowerCase())throw Error('integrity')}
  const storage:ModelCache={
    async get(a,signal){if(signal.aborted)throw Error('cancelled')
      const file=await target(a);if(!file.exists)return
      try{if(file.size!==a.size)throw Error('size');const bytes=await file.bytes();if(signal.aborted)throw Error('cancelled');await verify(a,bytes);return bytes}
      catch(e){if(!signal.aborted&&file.exists)await file.delete();throw e}},
    async put(a,bytes){
      const home=dir();await home.create({intermediates:true,idempotent:true})
      const file=await target(a),part=new File(home,'part-'+Date.now()+'-'+(++sequence)+'-'+Math.random().toString(36).slice(2))
      let moved=false
      try {await part.create({overwrite:false});await part.write(bytes)
        // A temp file and its destination are on the same app-cache filesystem. Never copy into a live cache entry.
        if(file.exists){const prior=await storage.get(a,new AbortController().signal).catch(()=>undefined);if(prior)return}
        await part.move(file);moved=true
      }finally{if(!moved&&part.exists)await part.delete()}
    },
    async remove(a){const f=await target(a);if(!f.exists)return false;await f.delete();return true},
  }
  return buildAssetStore('EXPO',()=>!!hasher(),verify,storage,async()=>{const d=dir();if(!d.exists)return false;await d.delete();return true})
}
