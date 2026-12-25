import {createResumeDownload,type DownloadStore} from './resume.ts'
import {grantFile,loadExpoFiles,type CacheFile,type ExpoFiles} from '../../storage/file/expo-files.ts'
import {loadExpoFetch} from '../http/expo-fetch.ts'
import type {ResumableOptions} from './durable.ts'
import {nativeDurable} from './durable.native.ts'
let sequence=0
/** 原生只读写本模块创建的 app-cache 文件，偏移沿用官方 FileHandle.offset。 */
export async function createNativeResumeStore(fs:ExpoFiles):Promise<DownloadStore>{
 const target=new fs.File(fs.Paths.cache,'sindre-resume-'+Date.now().toString(36)+'-'+(++sequence)+'.part') as CacheFile&{size:number|null}
 target.create({overwrite:false})
 return{size:async()=>{const n=target.size;if(typeof n!=='number'||!Number.isSafeInteger(n)||n<0)throw Error('size');return n},
   async open(offset){const h=target.open('w') as ReturnType<CacheFile['open']>&{offset:number|null;writeBytes(data:Uint8Array):Promise<void>}
     try{h.offset=offset;if(h.offset!==offset)throw Error('seek')}
     catch(e){h.close();throw e}
     let closed=false;return{append:data=>{if(closed)throw Error('closed');return h.writeBytes(data)},async close(){if(!closed){closed=true;h.close()}}}},
   async finish(name){return grantFile({name,path:target.uri,size:target.size??undefined},target)},
   async discard(){target.delete()},
 }
}
export function nativeResume(url:string,config:ResumableOptions={}){
 if(config.resumeKey!==undefined)return nativeDurable(url,config)
 const fs=loadExpoFiles(),fetcher=loadExpoFetch()
 return createResumeDownload(url,{platform:'RN',fetcher,createStore:fs?()=>createNativeResumeStore(fs):undefined},config)
}
