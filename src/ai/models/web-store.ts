import type {ModelAsset} from '../index.ts'
import {buildAssetStore, type ModelCache} from './asset-store.ts'
export type {ModelCache} from './asset-store.ts'
const cacheName='sindremobile-ai-models-v1'
/** 仅保存显式下载且验过大小和摘要的模型，不缓存图像、音频或识别结果。 */
export function createWebModelStore() {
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
    async put(a,b){const bucket=await caches.open(cacheName);await bucket.put(key(a),new Response(Uint8Array.from(b),{
      headers:{'content-length':String(a.size),'content-type':'application/octet-stream'}}))},
    async remove(a){return supported()?(await caches.open(cacheName)).delete(key(a)):false},
  }
  return buildAssetStore('H5',supported,digest,storage,()=>caches.delete(cacheName))
}
