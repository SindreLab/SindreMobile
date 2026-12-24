import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { RTCPeerConnection as NodePeer } from 'werift'
const {nearby}=await import(createRequire(new URL('../../package.json',import.meta.url)).resolve('sindremobile/connect'))
const defer=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {resolve,promise}}
const sockets=[],cache=nearby.createReceiveCache(),files=[],checks=[],live=[]
async function link(){
 const inv=defer(),ans=defer(),both=defer(),codes=[],counter={bytes:0}
 const conn=config=>{
   assert.deepEqual(config.iceServers,[])
   const pc=new NodePeer({...config,iceAdditionalHostAddresses:['127.0.0.1'],iceInterfaceAddresses:{udp4:'127.0.0.1'},iceUseIpv4:true,iceUseIpv6:false})
   const original=pc.createDataChannel.bind(pc)
   pc.createDataChannel=(label,options)=>{const ch=original(label,options),send=ch.send.bind(ch);ch.send=v=>{if(v instanceof ArrayBuffer)counter.bytes+=v.byteLength;return send(v)};return ch}
   sockets.push(pc);return pc
 }
 const confirm=async({code})=>{codes.push(code);if(codes.length===2)both.resolve(codes[0]===codes[1]);return both.promise}
 const first=nearby.chat({createConnection:conn,timeoutMs:20000,exchange:v=>{inv.resolve(v);return ans.promise},confirm})
 const offer=await Promise.race([inv.promise,first.then(x=>{if(!x.ok)throw Error(x.reason)})])
 const second=nearby.chat({invite:offer,createConnection:conn,timeoutMs:20000,exchange:v=>{ans.resolve(v)},confirm,
   receiveCache:cache,acceptFile:m=>{checks.push(m);return true},onFile:file=>files.push(file)})
 const [a,b]=await Promise.all([first,second]);assert.ok(a.ok);assert.ok(b.ok);live.push(a.value,b.value)
 return{a:a.value,b:b.value,counter}
}
try{
 const bytes=Uint8Array.from({length:131089},(_,i)=>(i*7+17)%251),file={name:'offline.bin',bytes},opt={confirm:()=>true}
 const first=await link()
 const interrupted=await first.a.sendFile(file,{...opt,onProgress:n=>{if(n===32768){first.a.close();first.b.close()}}})
 assert.equal(interrupted.ok,false);assert.equal(first.counter.bytes,32768);assert.equal(cache.status().bytes,32768)
 const second=await link(),resumes=[]
 assert.ok((await second.a.sendFile(file,{...opt,onResume:r=>resumes.push(r)})).ok)
 assert.equal(resumes[0].offset,32768);assert.equal(second.counter.bytes,98321);assert.equal(files.length,1);assert.deepEqual(files[0].bytes,bytes)
 assert.ok((await second.a.sendFile(file,{...opt,onResume:r=>resumes.push(r)})).ok)
 assert.equal(resumes[1].alreadyReceived,true);assert.equal(second.counter.bytes,98321);assert.equal(files.length,1);assert.equal(checks.length,3)
 console.log('独立回环 WebRTC：131089 字节传到 32768 后双方断开；重新配对和收发确认后实际仅再发 98321 字节，全文件逐字节一致。再确认同一文件零字节、接收回调总计一次。非断电恢复或实体机。')
}finally{cache.clear();for(const p of live)p.close();await Promise.allSettled(sockets.map(s=>s.close()))}
