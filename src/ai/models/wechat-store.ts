import type Taro from '@tarojs/taro'
import type { ModelAsset } from '../index.ts'
import { buildAssetStore, type ModelCache } from './asset-store.ts'

type FS = Pick<Taro.FileSystemManager, 'stat'|'mkdir'|'readFile'|'writeFile'|'rename'|'unlink'|'rmdir'>
type Wx = {env?:{USER_DATA_PATH?:string};getFileSystemManager?:()=>FS}
type Hash = (data:Uint8Array)=>Promise<string>
const missing = (e:unknown) => /\bENOENT\b|no such file|file not exist/i.test(String((e as {errMsg?:unknown})?.errMsg ?? ''))
const completed = (op:(done:{success:()=>void;fail:(e:unknown)=>void})=>void) =>
  new Promise<void>((resolve,reject)=>op({success:resolve,fail:reject}))
let sequence = 0

/** 使用微信应用私有目录保存经核验的模型。微信没有 SHA‑256 的文件接口；可传已选用 SDK 的标准实现。 */
export function createWeChatModelStore(options:{sha256?:Hash;runtime?:Wx}={}) {
  const wx = options.runtime ?? (globalThis as {wx?:Wx}).wx
  const base = wx?.env?.USER_DATA_PATH?.replace(/\/+$/,'')
  const home = base && base+'/sindremobile-ai-models-v1'
  const resolveFs = () => { try{return wx?.getFileSystemManager?.()}catch{return undefined} }
  const hasher = ():Hash|undefined => {
    if(options.sha256)return options.sha256
    const subtle=globalThis.crypto?.subtle
    return typeof subtle?.digest === 'function' ? async bytes => {
      const out=await subtle.digest('SHA-256',Uint8Array.from(bytes))
      return Array.from(new Uint8Array(out),n=>n.toString(16).padStart(2,'0')).join('')
    } : undefined
  }
  const supported = () => {
    const fs=resolveFs()
    return Boolean(home&&hasher()&&fs&&['stat','mkdir','readFile','writeFile','rename','unlink','rmdir'].every(k=>typeof fs[k as keyof FS]==='function'))
  }
  async function hash(bytes:Uint8Array) {
    const fn=hasher()
    if(!fn)throw Error('unsupported')
    const result=await fn(bytes)
    if(typeof result!=='string'||!/^[0-9a-f]{64}$/i.test(result))throw Error('integrity')
    return result.toLowerCase()
  }
  const target=async(a:ModelAsset)=>{
    // 固定命名空间；未使用原始 id/版本作为路径，亦不依赖旧微信引擎未必提供的 TextEncoder。
    const identity=encodeURIComponent(JSON.stringify([a.id,a.version,a.sha256.toLowerCase()]))
    return home+'/'+await hash(Uint8Array.from(identity,c=>c.charCodeAt(0)))+'.model'
  }
  function inspect(fs:FS,path:string) {
    return new Promise<{size:number;isFile():boolean;isDirectory():boolean}|undefined>((yes,no)=>fs.stat({
      path,success:v=>yes(v.stats as Taro.Stats),fail:e=>missing(e)?yes(undefined):no(e),
    }))
  }
  async function remove(fs:FS,filePath:string) {
    try{await completed(cb=>fs.unlink({filePath,...cb}));return true}catch(e){if(missing(e))return false;throw e}
  }
  async function verify(a:ModelAsset,b:Uint8Array){
    if(!(b instanceof Uint8Array)||b.length!==a.size||await hash(b)!==a.sha256.toLowerCase())throw Error('integrity')
  }
  const storage:ModelCache={
    async get(a,signal){
      if(signal.aborted)throw Error('cancelled')
      const fs=resolveFs()!, path=await target(a), meta=await inspect(fs,path)
      if(!meta)return
      if(!meta.isFile()||meta.size!==a.size){if(meta.isFile())await remove(fs,path);throw Error('size')}
      const bytes=await new Promise<Uint8Array>((yes,no)=>fs.readFile({filePath:path,position:0,length:a.size,
        success:r=>r.data instanceof ArrayBuffer?yes(new Uint8Array(r.data)):no(Error('not binary')),fail:no}))
      if(signal.aborted)throw Error('cancelled')
      try{await verify(a,bytes)}catch(e){if(!signal.aborted)await remove(fs,path);throw e}
      return bytes
    },
    async put(a,bytes){
      const fs=resolveFs()!, dir=home!, path=await target(a)
      // 使用本应用目录内的临时文件；失败、配额不足或重命名失败不会把半截文件作为成功的模型。
      try{await completed(cb=>fs.mkdir({dirPath:dir,recursive:true,...cb}))}
      catch(e){if(!(await inspect(fs,dir))?.isDirectory())throw e}
      const tmp=dir+'/part-'+Date.now().toString(36)+'-'+(++sequence).toString(36)+'-'+Math.random().toString(36).slice(2)
      try{
        const data=bytes.buffer instanceof ArrayBuffer&&bytes.byteOffset===0&&bytes.byteLength===bytes.buffer.byteLength?bytes.buffer:Uint8Array.from(bytes).buffer
        await completed(cb=>fs.writeFile({filePath:tmp,data,...cb}))
        await completed(cb=>fs.rename({oldPath:tmp,newPath:path,...cb}))
      }finally{await remove(fs,tmp)}
    },
    async remove(a){return remove(resolveFs()!,await target(a))},
  }
  return buildAssetStore('WEAPP',supported,verify,storage,async()=>{
    const fs=resolveFs()!
    try{await completed(cb=>fs.rmdir({dirPath:home!,recursive:true,...cb}));return true}
    catch(e){if(missing(e))return false;throw e}
  })
}
