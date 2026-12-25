import {fileStore} from './durable-files.ts'
import {blockBytes,createDurableDownload,ResumeIssue,type RangeFetch,type ResumableOptions} from './durable.ts'

interface WXFS {
  accessSync(path:string):void
  statSync(path:string):{size:number}|Record<string,unknown>
  readFileSync(path:string,encoding?:'utf8'):ArrayBuffer|string
  writeFileSync(path:string,data:string|ArrayBuffer,encoding?:'utf8'):void
  appendFileSync(path:string,data:ArrayBuffer):void
  mkdirSync(path:string,recursive:boolean):void
  rmdirSync(path:string,recursive:boolean):void
  renameSync(oldPath:string,newPath:string):void
  unlinkSync(path:string):void
}
interface DownloadTask extends PromiseLike<{statusCode:number;tempFilePath:string}> {
  abort():void
  onHeadersReceived(fn:(event:{header:Record<string,unknown>})=>void):void
  offHeadersReceived?(fn:(event:{header:Record<string,unknown>})=>void):void
  onProgressUpdate?(fn:(event:{totalBytesWritten:number})=>void):void
  offProgressUpdate?(fn:(event:{totalBytesWritten:number})=>void):void
}
interface WX {
  env?:{USER_DATA_PATH?:string}
  getFileSystemManager?():WXFS
  downloadFile?(options:{url:string;header:Record<string,string>}):DownloadTask
}
let serial=0
function measuredSize(fs:WXFS,path:string):number {
  const size=fs.statSync(path).size
  if(typeof size!=='number'||!Number.isSafeInteger(size)||size<0)throw new ResumeIssue('execution_failed')
  return size
}
function bytes(fs:WXFS,path:string):Uint8Array{
  const value=fs.readFileSync(path)
  if(typeof value==='string')throw new ResumeIssue('execution_failed')
  return new Uint8Array(value)
}
function wxRanges(wx:WX,fs:WXFS):RangeFetch{
  return async(url,start,end,etag,abort)=>{
    const header:Record<string,string>={Range:'bytes='+start+'-'+end}
    if(etag)header['If-Range']=etag
    const task=wx.downloadFile!({url,header})
    let headers:Record<string,string>|undefined, refused=false, temp:string|undefined, closed=false
    const onHead=(event:{header:Record<string,unknown>})=>{
      headers={}; for(const [key,v] of Object.entries(event.header??{})) if(typeof v==='string'||typeof v==='number')headers[key.toLowerCase()]=String(v)
      if(Number(headers['content-length'])>blockBytes){refused=true;task.abort()}
    }
    const onProgress=(e:{totalBytesWritten:number})=>{if(e.totalBytesWritten>blockBytes){refused=true;task.abort()}}
    const close=async()=>{if(!closed&&temp){closed=true;try{fs.unlinkSync(temp)}catch{/* 微信也自行回收临时文件。 */}}}
    try {
      if(typeof task.abort!=='function'||typeof task.onHeadersReceived!=='function'){
        task.abort?.();void Promise.resolve(task).then(r=>{temp=r.tempFilePath;return close()},()=>{})
        throw new ResumeIssue('unsupported')
      }
      task.onHeadersReceived(onHead);task.onProgressUpdate?.(onProgress);abort.bind(()=>task.abort())
      const result=await task;temp=result.tempFilePath;abort.check()
      if(refused||!headers)throw new ResumeIssue('unavailable')
      return {status:result.statusCode,header:k=>headers?.[k.toLowerCase()]??null,
        async bytes(expected){if(!temp||measuredSize(fs,temp)!==expected)throw new ResumeIssue('execution_failed');return bytes(fs,temp)},close}
    }catch(e){await close();if(refused)throw new ResumeIssue('unavailable');throw e}
    finally{task.offHeadersReceived?.(onHead);task.offProgressUpdate?.(onProgress)}
  }
}
function journal(fs:WXFS,base:string,id:string){
  const root=base+'/sindremobile-download-v1/'+id, path=(n:string)=>root+'/'+n
  const exists=(p:string)=>{try{fs.accessSync(p);return true}catch{return false}}
  const ensure=()=>{if(!exists(root))fs.mkdirSync(root,true)}
  return fileStore({
    exists:n=>exists(path(n)),size:n=>measuredSize(fs,path(n)),
    async readText(n){const text=fs.readFileSync(path(n),'utf8');if(typeof text!=='string')throw new ResumeIssue('execution_failed');return text},
    async readBytes(n){return bytes(fs,path(n))},
    async putNew(n,data){
      ensure();const dest=path(n),tmp=path(n+'.writing')
      if(exists(dest))throw new ResumeIssue('unavailable')
      let saved=false
      try{if(typeof data==='string')fs.writeFileSync(tmp,data,'utf8');else fs.writeFileSync(tmp,new Uint8Array(data).buffer)
        fs.renameSync(tmp,dest);saved=true}
      finally{if(!saved&&exists(tmp))fs.unlinkSync(tmp)}
    },
    async clear(){if(exists(root))fs.rmdirSync(root,true)},
    async output(){
      ensure();const tmp=path('export.writing');fs.writeFileSync(tmp,new ArrayBuffer(0));let moved=false
      return {async append(b){fs.appendFileSync(tmp,new Uint8Array(b).buffer)},
        async finish(name,total){
          if(measuredSize(fs,tmp)!==total)throw new ResumeIssue('execution_failed')
          const out=base+'/sindre-ready-'+Date.now().toString(36)+'-'+(++serial)+'-'+Math.random().toString(36).slice(2)+'.bin'
          if(exists(out))throw new ResumeIssue('unavailable')
          fs.renameSync(tmp,out);moved=true;return {name,path:out,size:total}
        },async abort(){if(!moved&&exists(tmp))fs.unlinkSync(tmp)}}
    }
  })
}
/** 微信沿用 downloadFile 合法域名、响应头事件及应用私有文件管理器。没有这些接口不伪报续传。 */
export function wxDurable(url:string,config:ResumableOptions,wx:WX){
  let fs:WXFS|undefined
  try{fs=wx.getFileSystemManager?.()}catch{/* 非微信运行时。 */}
  const base=wx.env?.USER_DATA_PATH
  const supported=!!(base&&wx.downloadFile&&fs&&['accessSync','statSync','readFileSync','writeFileSync','appendFileSync','mkdirSync','rmdirSync','renameSync','unlinkSync'].every(n=>typeof fs?.[n as keyof WXFS]==='function'))
  return createDurableDownload(url,config,{platform:'WEAPP',fetchRange:supported?wxRanges(wx,fs!):undefined,
    withStore:supported?async(id,work)=>work(journal(fs!,base!,id)):undefined})
}
