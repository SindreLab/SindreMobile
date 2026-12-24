import test from 'node:test'
import assert from 'node:assert/strict'
import { nearby } from 'sindremobile/connect'
import { messageSession } from '../src/connect/messaging.ts'

const endpoint = (port) => {
 const channel=new EventTarget()
 Object.assign(channel,{readyState:'open', send(value){port.postMessage(value)},close(){port.close()}})
 port.addEventListener('message',x=>channel.dispatchEvent(new MessageEvent('message',{data:x.data})))
 port.start();return channel
}
function pair(a={},b={}){
 const {port1,port2}=new MessageChannel(),ca=endpoint(port1),cb=endpoint(port2)
 const close=()=>{ca.readyState='closed';cb.readyState='closed';ca.close();cb.close();ca.dispatchEvent(new Event('close'));cb.dispatchEvent(new Event('close'))}
 return [messageSession(ca,'a',a,close),messageSession(cb,'b',b,close)]
}
test('公开入口在缺少系统 WebRTC 时不发信令，无确认不发起连接，预取消不唤起交互',async()=>{
 let exchanges=0
 const options={exchange:()=>{exchanges++},confirm:()=>true}
 assert.equal((await nearby.chat(options)).reason,'unsupported')
 assert.equal((await nearby.chat({exchange:options.exchange})).reason,'permission_denied')
 assert.equal((await nearby.chat({...options,signal:AbortSignal.abort()})).reason,'cancelled')
 assert.equal(exchanges,0)
})
test('不是本库的邀请或声明了其他用途时，在创建网络连接之前返回错误',async()=>{
 let calls=0
 for(const invite of ['','https://localhost/','sindre-peer/1 {}','sindre-peer/1 '+JSON.stringify({type:'offer',sdp:'m=audio 9 UDP/TLS/RTP/SAVPF 111'})]){
   const r=await nearby.chat({invite,createConnection:()=>{calls++;throw Error()},exchange:()=>'',confirm:()=>true})
   assert.equal(r.reason,'execution_failed')
 }
 assert.equal(calls,0)
})
test('单对单模拟数据通道双向文字须得到应用接收结果；不完整消息不称为送达',async()=>{
 const aa=[],bb=[]
 const [a,b]=pair({onText:t=>{aa.push(t)}},{onText:t=>{if(t==='拒收')throw Error();bb.push(t)}})
 try{
   assert.equal((await a.sendText('甲到乙')).ok,true);assert.equal((await b.sendText('乙到甲')).ok,true)
   assert.deepEqual(aa,['乙到甲']);assert.deepEqual(bb,['甲到乙'])
   assert.equal((await a.sendText('拒收')).reason,'permission_denied');assert.equal((await a.sendText('后续')).ok,true)
   assert.equal((await b.sendText('   ')).reason,'execution_failed')
   assert.equal((await b.sendText('X'.repeat(4097))).reason,'execution_failed')
 }finally{a.close();b.close()}
})
test('本端确认、对端同意、逐块完整性和最终回调均满足才算文件完成；文件不接触磁盘',async()=>{
 const offered=[],files=[],p=[]
 let accepted=false
 const [a,b]=pair({},{acceptFile:meta=>{offered.push(meta);return accepted},onFile:file=>{files.push(file)}})
 const bytes=Uint8Array.from({length:131073},(_,i)=>(13*i+17)%251), input={name:'测试牙模.ply',bytes}
 try{
   assert.equal((await a.sendFile(input,{confirm:()=>false})).reason,'cancelled');assert.equal(offered.length,0)
   assert.equal((await a.sendFile(input,{confirm:()=>true})).reason,'permission_denied');assert.equal(files.length,0)
   accepted=true;assert.equal((await a.sendFile(input,{confirm:()=>true,onProgress:(sent,total)=>{p.push(sent);assert.equal(total,bytes.length)}})).ok,true)
   assert.deepEqual(files[0].bytes,bytes);assert.equal(p.at(-1),bytes.length);assert.ok(p.length>1)
   assert.equal((await a.sendFile({...input,name:'../bad'},{confirm:()=>true})).reason,'execution_failed')
   assert.equal((await a.sendFile({...input,bytes:new Uint8Array(2097153)},{confirm:()=>true})).reason,'execution_failed')
 }finally{a.close();b.close()}
})
test('正在接收时关闭，迟到的接收确认不触发数据投递或自动重试',async()=>{
 let waiting,yes;const dialog=new Promise(r=>{waiting=r}),decision=new Promise(r=>{yes=r});let delivered=0
 const [a,b]=pair({},{acceptFile:()=>{waiting();return decision},onFile:()=>{delivered++}})
 try{
   const send=a.sendFile({name:'tiny.bin',bytes:Uint8Array.of(1)},{confirm:()=>true})
   await dialog;b.close();assert.equal((await send).ok,false);yes(true)
   await new Promise(r=>setImmediate(r));assert.equal(delivered,0)
 }finally{a.close();b.close()}
})

test('本端确认弹窗可立即取消；未确认不发送 offer，稍后仍能向同一个对端发送',async()=>{
 let release,offered=0;const wait=new Promise(r=>{release=r})
 const [a,b]=pair({},{acceptFile:()=>{offered++;return true},onFile:()=>{}})
 const ctl=new AbortController()
 try{const pending=a.sendFile({name:'input.bin',bytes:Uint8Array.of(1)},{signal:ctl.signal,confirm:()=>wait})
   await new Promise(r=>setImmediate(r));ctl.abort();assert.equal((await pending).reason,'cancelled')
   release(true);await new Promise(r=>setImmediate(r));assert.equal(offered,0)
   assert.equal((await a.sendFile({name:'next.bin',bytes:Uint8Array.of(2)},{confirm:()=>true})).ok,true)
 }finally{a.close();b.close()}
})


test('固定双向通道拒绝错误子协议、错误 id、乱序和有限重传，未发出邀请',async()=>{
 for(const override of [{protocol:''},{id:1},{negotiated:false},{ordered:false},{maxRetransmits:0},{maxPacketLifeTime:500}]){
   const pc=new EventTarget(),ch=new EventTarget(); let exchanged=0,closed=0
   Object.assign(ch,{label:'sindremobile.chat.1',protocol:'sindremobile.chat.1',ordered:true,id:0,negotiated:true,
     maxRetransmits:null,maxPacketLifeTime:null,close:()=>{closed++}},override)
   Object.assign(pc,{createDataChannel:(label,options)=>{assert.equal(options.negotiated,true);return ch},close:()=>{}})
   const result=await nearby.chat({createConnection:()=>pc,exchange:()=>{exchanged++},confirm:()=>true,timeoutMs:150})
   assert.equal(result.reason,'execution_failed');assert.equal(exchanged,0);assert.equal(closed,1)
 }
})
test('宿主返回截断摘要时不发送文件元数据或内容',async()=>{
 const ch=new EventTarget();let sends=0,closed=0
 Object.assign(ch,{readyState:'open',send:()=>{sends++}})
 const peer=messageSession(ch,'a',{},()=>{closed++},async()=>new ArrayBuffer(16))
 const sent=await peer.sendFile({name:'a.bin',bytes:Uint8Array.of(42)},{confirm:()=>true})
 assert.equal(sent.reason,'execution_failed');assert.equal(sends,0);assert.equal(closed,1)
})
