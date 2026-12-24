import {capabilityFailure,type Result,type Reason} from '../../platform/capability.ts'
import type {MobileFile} from './reference.ts'

const maxBytes=32*1024*1024
const maxEntries=512
type Options={limit?:number;signal?:AbortSignal}
export interface ArchiveEntry{name:string;bytes:Uint8Array}
export interface ZIPCodec {
  zipSync(files:Record<string,Uint8Array>):Uint8Array
  unzipSync(data:Uint8Array,options:{filter:(entry:{name:string;originalSize:number})=>boolean}):Record<string,Uint8Array>
}
let zipCodec:ZIPCodec|undefined
/** 仅应用选装 fflate 等成熟 ZIP 实现，不强加压缩依赖。 */
export function setZIPCodec(codec?:ZIPCodec){zipCodec=codec}
type Reader=(file:MobileFile,limit:number,signal?:AbortSignal)=>Promise<Uint8Array>
type Preview={kind:'text'|'image'|'pdf';mime:string;bytes:Uint8Array;text?:string;/** 只在浏览器生成，调用方用毕释放。 */uri?:string;release():void}
export class FileOperationError extends Error{readonly reason:Reason;constructor(reason:Reason){super(reason);this.reason=reason}}
function check(signal?:AbortSignal){if(signal?.aborted)throw new FileOperationError('cancelled')}
function size(bytes:number,limit:number){if(!Number.isSafeInteger(bytes)||bytes<0||bytes>limit)throw new FileOperationError('unavailable')}
function name(path:string){
  if(typeof path!=='string'||!path||path.length>512||path.startsWith('/')||path.includes('\\')||path.includes(':')||/[\x00-\x1f\x7f]/.test(path)||path.split('/').some(x=>!x||x==='.'||x==='..'||x==='__proto__'||x==='constructor'||x==='prototype'))throw new FileOperationError('unavailable')
  return path
}
const notAvailable=()=>{throw new FileOperationError('unsupported')}
export function createFileActions(platform:()=>string,readPath:Reader=async()=>notAvailable()){
  function failure<T>(op:string,why:Reason){return capabilityFailure<T>('file.'+op,platform(),why,
    why==='cancelled'?'已取消。':why==='unsupported'?'当前平台或应用未接入所需文件能力。':why==='permission_denied'?'无法读取授权文件。':why==='unavailable'?'请检查文件格式、大小或可用预览类型。':'文件操作失败。')}
  async function run<T>(op:string,action:()=>Promise<T>):Promise<Result<T>>{
    try{return {ok:true,value:await action()}}catch(e){return failure(op,e instanceof FileOperationError?e.reason:(e as {name?:string})?.name==='NotAllowedError'?'permission_denied':(e as {name?:string})?.name==='NotSupportedError'?'unsupported':(e as {name?:string})?.name==='AbortError'?'cancelled':'execution_failed')}
  }
  async function bytes(file:MobileFile,{limit=maxBytes,signal}:Options={}){
    check(signal);size(limit,maxBytes)
    if(!file||typeof file.name!=='string')throw new FileOperationError('unavailable')
    let data:Uint8Array
    if(typeof Blob!=='undefined'&&file.blob instanceof Blob){size(file.blob.size,limit);data=new Uint8Array(await file.blob.arrayBuffer())}
    else data=await readPath(file,limit,signal)
    check(signal);size(data.length,limit);return data
  }
  const read=(file:MobileFile,options?:Options)=>run('read',()=>bytes(file,options))
  return {read,
    readText:(file:MobileFile,options?:Options)=>run('readText',async()=>new TextDecoder('utf-8',{fatal:true}).decode(await bytes(file,options))),
    preview:(file:MobileFile,options:Options={})=>run<Preview>('preview',async()=>{
      const data=await bytes(file,options),ext=file.name.toLowerCase().split('.').at(-1),prefix=Array.from(data.subarray(0,8))
      let kind:Preview['kind'],mime:string,text:string|undefined
      if(prefix.slice(0,4).join(',')==='37,80,68,70'){kind='pdf';mime='application/pdf'}
      else if(prefix.join(',')==='137,80,78,71,13,10,26,10'){kind='image';mime='image/png'}
      else if(prefix.slice(0,3).join(',')==='255,216,255'){kind='image';mime='image/jpeg'}
      else if(['txt','md','csv','json','log'].includes(ext!)){kind='text';mime='text/plain';text=new TextDecoder('utf-8',{fatal:true}).decode(data)}
      else throw new FileOperationError('unsupported')
      // 不生成 HTML/SVG 可执行文档，不自动打开第三方应用。
      const uri=platform()==='H5'&&typeof URL!=='undefined'&&typeof URL.createObjectURL==='function'?URL.createObjectURL(new Blob([Uint8Array.from(data)],{type:mime})):undefined
      let released=false
      return {kind,mime,bytes:data,text,uri,release(){if(!released){released=true;if(uri)URL.revokeObjectURL(uri)}}}
    }),
    zip:(inputs:readonly (MobileFile|ArchiveEntry)[],options:Options={})=>run('zip',async()=>{
      if(!zipCodec)throw new FileOperationError('unsupported')
      check(options.signal);size(inputs.length,maxEntries);const cap=options.limit??maxBytes;size(cap,maxBytes)
      let total=0;const entries:Record<string,Uint8Array>=Object.create(null)
      for(const f of inputs){check(options.signal);const path=name(f.name);if(path in entries)throw new FileOperationError('unavailable')
        const data='bytes' in f?f.bytes:await bytes(f,{...options,limit:cap-total});if(!(data instanceof Uint8Array))throw new FileOperationError('unavailable')
        total+=data.length;size(total,cap);entries[path]=data}
      const out=zipCodec.zipSync(entries);check(options.signal);size(out.length,cap);return out
    }),
    unzip:(archive:MobileFile|Uint8Array,options:Options={})=>run<ArchiveEntry[]>('unzip',async()=>{
      if(!zipCodec)throw new FileOperationError('unsupported')
      const cap=options.limit??maxBytes;size(cap,maxBytes);const data=archive instanceof Uint8Array?archive:await bytes(archive,options);size(data.length,cap)
      const names=new Set<string>();let total=0,count=0
      const expanded=zipCodec.unzipSync(data,{filter(entry){check(options.signal);size(++count,maxEntries)
        if(entry.name.endsWith('/')){name(entry.name.slice(0,-1));return false}
        const path=name(entry.name);if(names.has(path))throw new FileOperationError('unavailable')
        size(entry.originalSize,cap);total+=entry.originalSize;size(total,cap);names.add(path);return true}})
      check(options.signal);let actual=0
      return Object.entries(expanded).map(([path,data])=>{name(path);if(!names.has(path)||!(data instanceof Uint8Array))throw new FileOperationError('execution_failed');actual+=data.length;size(actual,cap);return{name:path,bytes:data}})
    }),
  }
}
/** 微信文件对象由调用者从系统选取/应用自身缓存取得；访问的是单条引用而非目录扫描。 */
interface WxFiles{stat(args:{path:string;success:(x:{stats:{size:number}})=>void;fail:()=>void}):void;readFile(args:{filePath:string;position:number;length:number;success:(x:{data:ArrayBuffer})=>void;fail:()=>void}):void}
export function wechatRead(fs:WxFiles):Reader{return async(file,limit,signal)=>{
  if(typeof file.path!=='string'||!/^wxfile:\/\//.test(file.path))throw new FileOperationError('permission_denied')
  const path=file.path;const length=await new Promise<number>((resolve,reject)=>fs.stat({path,success:x=>resolve(x.stats.size),fail:()=>reject(new FileOperationError('permission_denied'))}))
  size(length,limit);check(signal);if(!length)return new Uint8Array()
  const data=await new Promise<ArrayBuffer>((resolve,reject)=>fs.readFile({filePath:path,position:0,length,success:x=>resolve(x.data),fail:()=>reject(new FileOperationError('permission_denied'))}))
  check(signal);if(!(data instanceof ArrayBuffer))throw new FileOperationError('execution_failed');size(data.byteLength,limit);return new Uint8Array(data)
}}
