import {grantFile,loadExpoFiles,type ReadableFile} from '../../storage/file/expo-files.ts'
import {loadExpoFetch} from '../http/expo-fetch.ts'
import {fileStore} from './durable-files.ts'
import {createDurableDownload, fetchRanges, ResumeIssue, type ResumableOptions} from './durable.ts'

interface Directory {readonly exists:boolean;create(options:{intermediates:true;idempotent:true}):void;delete():void}
interface NativeFile extends ReadableFile {
  readonly exists:boolean; readonly size:number; readonly uri:string
  create(options:{overwrite:false}):void
  bytes():Promise<Uint8Array>;text():Promise<string>; write(data:string|Uint8Array):void|Promise<void>
  move(to:NativeFile):void|Promise<void>;delete():void
  open(mode:'r'):ReturnType<ReadableFile['open']>
  open(mode:'w'):{writeBytes(data:Uint8Array):Promise<void>;close():void}
}
interface FS {
  Paths:{document:unknown;cache:unknown}
  Directory:new(parent:unknown,...segments:string[])=>Directory
  File:new(parent:unknown,name:string)=>NativeFile
}
let serial=0
/** Expo 已锁定的 File/Directory；仅访问模块拥有的目录，重启后重新签发本会话 MobileFile 授权。 */
export function nativeJournal(fs:FS,id:string) {
  const root=new fs.Directory(fs.Paths.document,'sindremobile-download-v1',id)
  const file=(name:string)=>new fs.File(root,name)
  const ensure=()=>root.create({intermediates:true,idempotent:true})
  return fileStore({
    exists:n=>file(n).exists,size:n=>file(n).size,readText:n=>file(n).text(),readBytes:n=>file(n).bytes(),
    async putNew(n,body){
      ensure()
      const temp=file(n+'.writing'), dest=file(n)
      if(dest.exists)throw new ResumeIssue('unavailable')
      if(temp.exists)temp.delete()
      temp.create({overwrite:false});let moved=false
      try{await temp.write(body);await temp.move(dest);moved=true}
      finally{if(!moved && temp.exists)temp.delete()}
    },
    async clear(){if(root.exists)root.delete()},
    async output(){
      ensure();const temp=file('export.writing');if(temp.exists)temp.delete()
      temp.create({overwrite:false})
      let handle:ReturnType<NativeFile['open']>|undefined
      try{handle=temp.open('w')}catch(e){temp.delete();throw e}
      return {
        async append(b){await handle!.writeBytes(b)},
        async finish(name,total){
          handle!.close();handle=undefined
          if(temp.size!==total)throw new ResumeIssue('execution_failed')
          const out=new fs.File(fs.Paths.cache,'sindre-ready-'+Date.now().toString(36)+'-'+(++serial)+'-'+Math.random().toString(36).slice(2)+'.bin')
          if(out.exists)throw new ResumeIssue('unavailable')
          await temp.move(out);return grantFile({name,size:total,path:out.uri},out)
        },
        async abort(){try{handle?.close()}finally{if(temp.exists)temp.delete()}},
      }
    }
  })
}
export function nativeDurable(url:string,config:ResumableOptions){
  const fs=loadExpoFiles() as unknown as FS|undefined, request=loadExpoFetch()
  const supported=!!(fs?.Directory && fs.Paths?.document && fs.Paths?.cache && request && typeof AbortController!=='undefined')
  return createDurableDownload(url,config,{platform:'RN',fetchRange:supported?fetchRanges(request!):undefined,
    withStore:supported?async(id,work)=>work(nativeJournal(fs!,id)):undefined})
}
