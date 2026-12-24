import type {MobileFile} from 'sindremobile/storage/file'
type NativeFile=Blob&{exists:boolean;create(opts:{overwrite:false}):void;open(mode:'w'):{writeBytes(bytes:Uint8Array):Promise<void>;close():void};delete():void}
type FS={File:new (...segments:unknown[])=>NativeFile;Directory:{pickDirectoryAsync:()=>Promise<unknown>}}
function fs():FS{
 try{if(require('expo-file-system/package.json').version==='58.0.18')return require('expo-file-system') as FS}catch{}
 throw Error('当前宿主未安装受支持的官方文件模块。')
}
export async function selectedBytes(f:MobileFile){
 if(!f.path||!/^(?:content|file):\/\//i.test(f.path))throw Error('未获得用户选中的本地文件。')
 const data=new (fs().File)(f.path),limit=2*1024*1024
 if(!Number.isSafeInteger(data.size)||data.size<1||data.size>limit)throw Error('只可读取大小明确且不超过 2 MiB 的所选文件。')
 const expected=data.size,bytes=new Uint8Array(await data.slice(0,limit+1).arrayBuffer())
 if(bytes.length!==expected)throw Error('文件已变化或没有完整读取。')
 return bytes
}
export async function saveSelected(name:string,bytes:Uint8Array){
 if(!name||name.length>160||/[\\/\x00-\x1f\x7f]/.test(name)||name==='.'||name==='..')throw Error('文件名无效。')
 const api=fs(),dir=await api.Directory.pickDirectoryAsync(),file=new api.File(dir,name)
 if(file.exists)throw Error('已存在同名文件；不会覆盖。请另选目录。')
 let created=false;try{file.create({overwrite:false});created=true;const h=file.open('w');try{await h.writeBytes(bytes)}finally{h.close()}return '已保存到选定目录。'}
 catch(e){if(created)try{file.delete()}catch{}throw e}
}
