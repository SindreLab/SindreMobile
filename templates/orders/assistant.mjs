/** 服务端本机 Ollama 适配，不露出远程推理地址或访问密钥给客户端。调用前由部署者安装自己的离线模型。 */
export function localGenerator(model, fallbackFetch=fetch){
  if(typeof model!=='string'||!(new RegExp('^[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,127}$')).test(model)||/cloud/i.test(model))throw Error('须指定已安装的本地模型名称。')
  return async function(prompt,signal){
    const r=await fallbackFetch('http://127.0.0.1:11434/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},
      redirect:'error',body:JSON.stringify({model,prompt,stream:false,options:{num_predict:768}}),signal})
    if(!r.ok||!r.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw Error('本机模型服务未返回 JSON。')
    const reader=r.body?.getReader();if(!reader)throw Error('模型服务响应为空。')
    const chunks=[];let length=0
    try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>128*1024){await reader.cancel();throw Error('模型回复超过上限。')}chunks.push(Buffer.from(value))}}finally{reader.releaseLock()}
    const body=JSON.parse(Buffer.concat(chunks,length).toString('utf8'))
    if(body?.done!==true||typeof body.response!=='string'||!body.response.trim()||body.response.length>12000)throw Error('没有完整的模型回复。')
    return body.response
  }
}
