/** 只读取显示所需 STL，不上传文件；流式检查预算，不能只相信 Content-Length。 */
export async function readSTLSource(src:string | ArrayBuffer, limit:number, signal:AbortSignal): Promise<ArrayBuffer> {
  if (!Number.isSafeInteger(limit) || limit<=0) throw Error('文件大小上限无效。')
  if (src instanceof ArrayBuffer) {
    if (!src.byteLength || src.byteLength>limit) throw Error('模型为空或超过大小上限。')
    return src
  }
  const url = new URL(src, location.href)
  if (url.username || url.password || !(url.protocol==='https:' ||
      ((url.protocol==='http:' || url.protocol==='blob:') && url.origin===location.origin))) {
    throw Error('请使用相对路径、HTTPS 地址或本页的文件对象。')
  }
  const response=await fetch(url,{signal,credentials:'same-origin',referrerPolicy:'no-referrer'})
  if(!response.ok)throw Error('无法读取模型（HTTP '+response.status+'）。')
  if(Number(response.headers.get('content-length'))>limit){
    await response.body?.cancel();throw Error('模型超过大小上限。')
  }
  if(!response.body)throw Error('模型没有可读内容。')
  const reader=response.body.getReader(), chunks: Uint8Array[]=[]
  let size=0
  try {
    while(true){
      const {done,value}=await reader.read()
      if(done)break
      size+=value.byteLength
      if(size>limit){await reader.cancel();throw Error('模型超过大小上限。')}
      chunks.push(value)
    }
  }finally{reader.releaseLock()}
  if(!size)throw Error('模型没有可读内容。')
  const data=new Uint8Array(size);let at=0
  for(const chunk of chunks){data.set(chunk,at);at+=chunk.length}
  return data.buffer
}
/** 读取器按声明面数分配几何数组；先核实表长，文本输入则必须为 ASCII STL。 */
export function inspectSTL(bytes:ArrayBuffer) {
  if(bytes.byteLength>=84){
    const count=new DataView(bytes).getUint32(80,true)
    if(count>0 && 84+50*count===bytes.byteLength)return
  }
  const start=new TextDecoder().decode(new Uint8Array(bytes,0,Math.min(84,bytes.byteLength)))
  // 与 STLLoader 的 ASCII 识别边界一致，避免任意二进制被解释成面数。
  if(!/^solid(?:\s|$)/.test(start) || start.includes('\u0000'))throw Error('不支持或损坏的 STL 文件。')
}
