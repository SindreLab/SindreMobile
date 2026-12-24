import type {MobileFile} from 'sindremobile/storage/file'
const limit=2*1024*1024
export async function selectedBytes(f:MobileFile){
 if(!f.blob)throw Error('当前端未提供可在本会话读取的文件；未传送。')
 if(f.blob.size<1||f.blob.size>limit)throw Error('请选择 1 字节至 2 MiB 的文件。')
 const data=new Uint8Array(await f.blob.slice(0,limit+1).arrayBuffer())
 if(data.length!==f.blob.size)throw Error('未读取完整的所选文件。')
 return data
}
export async function saveSelected(name:string,bytes:Uint8Array){
 if(typeof document==='undefined'||typeof URL.createObjectURL!=='function')throw Error('本机宿主未提供导出。文件仍在本页内存中。')
 const url=URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer],{type:'application/octet-stream'}))
 const a=document.createElement('a');a.download=name;a.href=url;a.hidden=true;document.body.append(a)
 try{a.click()}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
 return '已向浏览器请求另存为，最终结果请在下载目录核对。'
}
