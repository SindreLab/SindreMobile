import Taro from '@tarojs/taro'

/** 只读用户选定的模型。远程文件受下载域名限制；取消或离开页面不再解析旧资源。 */
export function miniSTLSource(src:string|ArrayBuffer, limit:number) {
  let cancelled=false, exceeded=false, download:ReturnType<typeof Taro.downloadFile>|undefined
  const check=(n:number)=>{if(!Number.isSafeInteger(n)||n<=0||n>limit)throw new Error('模型为空或超过大小上限。')}
  const result=(async()=>{
    if(!Number.isSafeInteger(limit)||limit<=0)throw new Error('文件大小限制无效。')
    if(src instanceof ArrayBuffer){check(src.byteLength);return src}
    const fs=Taro.getFileSystemManager()
    if(!fs||typeof src!=='string'||!src.trim())throw new Error('请提供有效的模型地址或文件内容。')
    let path=src,temp=''
    try{
      if(src.startsWith('//'))throw new Error('只支持已选本地文件、包内文件或已配置的 HTTPS 地址。')
      if(/^https:\/\//i.test(src)){
        if(!/^https:\/\/[^/\s@?#]+(?:[/?#]|$)/i.test(src))throw new Error('模型地址不能包含账号。')
        download=Taro.downloadFile({url:src})
        download.onProgressUpdate?.(p=>{if(p.totalBytesWritten>limit||p.totalBytesExpectedToWrite>limit){exceeded=true;download?.abort()}})
        const reply=await download
        temp=reply.tempFilePath
        if(reply.statusCode<200||reply.statusCode>=300||!temp)throw new Error('无法下载模型。')
        path=temp
      }else if(/^[a-z][a-z0-9+.-]*:/i.test(src)&&!/^wxfile:\/\//i.test(src))throw new Error('只支持已选本地文件、包内文件或已配置的 HTTPS 地址。')
      if(cancelled)throw new Error('已取消模型读取。')
      const size=await new Promise<number>((ok,bad)=>fs.stat({path,success:r=>{
        const info=r.stats
        if(Array.isArray(info)||!info.isFile())bad(new Error('模型并非普通文件。'));else ok(info.size)
      },fail:()=>bad(new Error('无法读取模型文件。'))}))
      check(size)
      if(cancelled)throw new Error('已取消模型读取。')
      // 在读入前核对文件大小。还限定读取长度，防止 stat 和 readFile 之间文件突然增长。
      const bytes=await new Promise<ArrayBuffer>((ok,bad)=>fs.readFile({filePath:path,length:size,position:0,
        success:r=>typeof r.data==='string'?bad(new Error('模型不是二进制数据。')):ok(r.data),
        fail:()=>bad(new Error('无法读取模型文件。'))}))
      if(bytes.byteLength!==size)throw new Error('模型在读取时发生变化，请重试。')
      return bytes
    }finally{download=undefined;if(temp)try{fs.unlink({filePath:temp,fail:()=>{}})}catch{/* 临时文件也由系统定期回收。 */}}
  })().catch((e:unknown)=>{if(exceeded)throw new Error('模型超过大小上限。');throw e})
  return {result,cancel:()=>{cancelled=true;try{download?.abort()}catch{/* 已结束的下载无需取消。 */}}}
}
