import test from 'node:test'
import assert from 'node:assert/strict'
import {nearby} from 'sindremobile/connect'
import {messageSession} from '../src/connect/messaging.ts'
const file=(id)=>({name:id+'.txt',bytes:Uint8Array.of(10,id,20)})
function pair({accept=()=>true,telemetry={}}={}){
 const {port1,port2}=new MessageChannel(),messages=[],files=[]
 const dc=port=>{const d=new EventTarget();Object.assign(d,{readyState:'open',send:x=>{telemetry.frames=(telemetry.frames??0)+1;port.postMessage(x)}})
  port.onmessage=e=>d.dispatchEvent(new MessageEvent('message',{data:e.data}));port.start();return d}
 const a=dc(port1),b=dc(port2)
 const close=()=>{a.readyState='closed';b.readyState='closed';port1.close();port2.close();a.dispatchEvent(new Event('close'));b.dispatchEvent(new Event('close'))}
 const first=messageSession(a,'a',{},close),second=messageSession(b,'b',{onText:x=>messages.push(x),acceptFile:accept,onFile:x=>files.push(x)},close)
 return {to:{name:'工位乙',peer:first},messages,files,close:()=>{first.close();second.close()}}
}
test('批量确认一次准确清单；第 2 件拒收后第 3 件仍可接收，返回逐件状态',async()=>{
 const seen=[],p=pair({accept:f=>{seen.push(f.name);return f.name!=='2.txt'}}),input=[1,2,3].map(file),manifest=[]
 try{
   const r=await nearby.sendFiles(input,{to:p.to,confirm:list=>{manifest.push(list);input[2].bytes.fill(99);return true}})
   assert.ok(r.ok);assert.equal(r.value.state,'partial');assert.deepEqual(r.value.files.map(x=>x.state),['delivered','declined','delivered'])
   assert.deepEqual(seen,['1.txt','2.txt','3.txt']);assert.deepEqual(p.files.map(f=>[f.name,...f.bytes]),[['1.txt',10,1,20],['3.txt',10,3,20]])
   assert.equal(manifest.length,1);assert.deepEqual(manifest[0],{to:p.to.name,value:[1,2,3].map(n=>({name:n+'.txt',size:3}))})
   assert.ok((await nearby.sendFile(file(4),{to:p.to,confirm:m=>m.to===p.to.name&&m.value.name==='4.txt'})).ok)
   assert.ok((await nearby.sendText('返程',{to:p.to})).ok);assert.deepEqual(p.messages,['返程'])
 }finally{p.close()}
})
test('批量清单无效或用户否决不发文件；中途取消不会误报余件已交付',async()=>{
 const traces={},p=pair({telemetry:traces})
 try{
   const options={to:p.to,confirm:()=>true}
   assert.equal((await nearby.sendFiles([file(1),{name:'../bad',bytes:new Uint8Array(2)}],options)).reason,'execution_failed')
   assert.equal((await nearby.sendFiles(Array(17).fill(file(1)),options)).reason,'execution_failed')
   assert.equal((await nearby.sendFiles([file(1)],{to:p.to,confirm:()=>false})).reason,'cancelled');assert.equal(traces.frames??0,0)
   const ctl=new AbortController()
   const r=await nearby.sendFiles([file(1),file(2)],{...options,signal:ctl.signal,onProgress:()=>ctl.abort()})
   assert.ok(r.ok);assert.deepEqual(r.value.files.map(x=>x.state),['delivered','not_attempted']);assert.equal(r.value.state,'partial')
 }finally{p.close()}
})
test('只在用户发起时读一次剪贴板，预览完整文本 / 目标并同意后送达普通聊天；显式手动粘贴不读系统',async()=>{
 const p=pair();let reads=0,prompts=0
 const config={to:p.to,read:async()=>{reads++;return {ok:true,value:'合成文本'}},confirm:({to,value})=>{prompts++;return to===p.to.name&&value==='合成文本'}}
 try{
   assert.ok((await nearby.shareClipboard(config)).ok);assert.equal(reads,1);assert.equal(prompts,1)
   assert.equal((await nearby.shareClipboard({...config,confirm:()=>false})).reason,'cancelled');assert.deepEqual(p.messages,['合成文本'])
   assert.ok((await nearby.shareClipboard({...config,text:'手动粘贴',confirm:m=>m.value==='手动粘贴'})).ok);assert.equal(reads,2)
   assert.equal((await nearby.shareClipboard({...config,read:async()=>({ok:false,reason:'permission_denied',message:'敏感细节不应回显'})})).reason,'permission_denied')
   assert.equal((await nearby.shareClipboard({...config,text:' '.repeat(20)})).reason,'execution_failed')
   assert.deepEqual(p.messages,['合成文本','手动粘贴'])
 }finally{p.close()}
})
test('无已确认联系人时不读剪贴板；等待系统读取时取消，不对迟到内容发起审批或发送',async()=>{
 const p=pair();let reads=0,approvals=0,finish
 try{
   const c=new AbortController(),cfg={to:p.to,read:()=>{reads++;return new Promise(r=>{finish=r})},confirm:()=>{approvals++;return true}}
   const no=await nearby.shareClipboard({...cfg,to:{name:'伪装者',peer:{sendText(){throw Error('no')}}}})
   assert.equal(no.reason,'unsupported');assert.equal(reads,0)
   const waiting=nearby.shareClipboard({...cfg,signal:c.signal})
   await new Promise(r=>setImmediate(r));c.abort();assert.equal((await waiting).reason,'cancelled');finish({ok:true,value:'迟到内容'})
   await new Promise(r=>setImmediate(r));assert.equal(approvals,0);assert.deepEqual(p.messages,[])
 }finally{p.close()}
})
