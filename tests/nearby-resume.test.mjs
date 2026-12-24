import test from 'node:test'
import assert from 'node:assert/strict'
import { nearby } from 'sindremobile/connect'
import { messageSession } from '../src/connect/messaging.ts'
import { receiveStore } from '../src/connect/resume.ts'

const sample=Uint8Array.from({length:131089},(_,i)=>(i*53+11)%251),file={name:'sample.bin',bytes:sample}
function pair(handlers={},override){
 const {port1,port2}=new MessageChannel(),counter={bytes:0}
 function endpoint(port,left){
   const dc=new EventTarget()
   Object.assign(dc,{readyState:'open',send:v=>{
     if(left&&v instanceof ArrayBuffer)counter.bytes+=v.byteLength
     if(!left&&override&&typeof v==='string')v=JSON.stringify(override(JSON.parse(v)))
     port.postMessage(v)
   }})
   port.addEventListener('message',e=>dc.dispatchEvent(new MessageEvent('message',{data:e.data})));port.start();return dc
 }
 const x=endpoint(port1,true),y=endpoint(port2,false)
 const close=()=>{x.readyState='closed';y.readyState='closed';x.dispatchEvent(new Event('close'));y.dispatchEvent(new Event('close'));port1.close();port2.close()}
 return {a:messageSession(x,'a',{},close),b:messageSession(y,'b',handlers,close),counter}
}
const options={confirm:()=>true}
test('中断后新会话需双方重新同意才续传；重复请求返回已确认回执，不重复上交文件',async()=>{
 const cache=nearby.createReceiveCache(),seen=[],files=[];let accept=true,p=pair({receiveCache:cache,acceptFile:m=>{seen.push(m);return accept},onFile:f=>files.push(f)})
 try{
 let broken=await p.a.sendFile(file,{...options,onProgress:n=>{if(n===32768)p.a.close()}})
 assert.equal(broken.ok,false);assert.equal(p.counter.bytes,32768);assert.deepEqual(cache.status(),{bytes:32768,received:false,busy:false})
 p=pair({receiveCache:cache,acceptFile:m=>{seen.push(m);return accept},onFile:f=>files.push(f)})
 accept=false;assert.equal((await p.a.sendFile(file,options)).reason,'permission_denied');assert.equal(p.counter.bytes,0)
 assert.equal(cache.status().bytes,32768);assert.equal(seen.at(-1).resumeBytes,32768)
 accept=true;const resumed=[]
 assert.equal((await p.a.sendFile(file,{...options,onResume:v=>resumed.push(v)})).ok,true)
 assert.deepEqual(resumed,[{offset:32768,total:sample.length,alreadyReceived:false}]);assert.equal(p.counter.bytes,sample.length-32768)
 assert.equal(files.length,1);assert.deepEqual(files[0].bytes,sample)
 const before=p.counter.bytes;assert.equal((await p.a.sendFile(file,{...options,onResume:v=>resumed.push(v)})).ok,true)
 assert.equal(p.counter.bytes,before);assert.equal(files.length,1);assert.equal(seen.at(-1).previouslyReceived,true)
 assert.equal(resumed.at(-1).alreadyReceived,true)
 assert.equal((await p.a.sendFile(file,{...options,resume:false})).ok,true);assert.equal(files.length,2);assert.equal(p.counter.bytes-before,sample.length)
 }finally{p.a.close();cache.clear()}
})
test('不同内容同名同尺寸、不同联系人缓存或显式清除都不复用原来的字节',async()=>{
 const cache=nearby.createReceiveCache(),other=nearby.createReceiveCache(),got=[]
 const receive=c=>({receiveCache:c,acceptFile:()=>true,onFile:f=>got.push(f.bytes[0])})
 let p=pair(receive(cache))
 try{
 await p.a.sendFile(file,{...options,onProgress:n=>{if(n===16384)p.a.close()}})
 p=pair(receive(other));assert.ok((await p.a.sendFile(file,options)).ok);assert.equal(p.counter.bytes,sample.length);p.a.close()
 const different={...file,bytes:sample.slice()};different.bytes[0]^=1
 p=pair(receive(cache));assert.ok((await p.a.sendFile(different,options)).ok);assert.equal(p.counter.bytes,sample.length)
 cache.clear();const before=p.counter.bytes;assert.ok((await p.a.sendFile(different,options)).ok);assert.equal(p.counter.bytes-before,sample.length)
 assert.deepEqual(got,[sample[0],different.bytes[0],different.bytes[0]])
 }finally{p.a.close();cache.clear();other.clear()}
})
test('不接受越界、非块对齐或伪造的完成偏移；未发送文件内容',async()=>{
 for(const ack of [{offset:1},{offset:-16384},{offset:sample.length},{offset:sample.length+1,received:true},{received:true,offset:0},{offset:16384,received:'ok'}]){
   const p=pair({acceptFile:()=>true,onFile:()=>{}},x=>x.t==='ready'?{...x,...ack}:x)
   try{assert.equal((await p.a.sendFile(file,options)).reason,'execution_failed');assert.equal(p.counter.bytes,0)}finally{p.a.close()}
 }
})
test('缓存锁、清除及五分钟有效期；迟到回写不能恢复已清除的内容',()=>{
 const cache=nearby.createReceiveCache(),store=receiveStore(cache),stamp=Date.now
 try{
 const start=Date.now();Date.now=()=>start
 const lease=store.start('case',store.peek('case'));assert.ok(lease)
 assert.equal(store.start('case',store.peek('case')),undefined)
 cache.clear();lease.pause(Uint8Array.of(42));assert.equal(cache.status().bytes,0)
 const good=store.start('case',store.peek('case'));good.pause(Uint8Array.of(1,2,3))
 Date.now=()=>start+300001;assert.deepEqual(cache.status(),{bytes:0,received:false,busy:false})
 }finally{Date.now=stamp;cache.clear()}
})
