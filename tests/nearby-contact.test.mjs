import test from 'node:test'
import assert from 'node:assert/strict'
import {nearby} from 'sindremobile/connect'
import {messageSession} from '../src/connect/messaging.ts'

const file=()=>({name:'片段.bin',bytes:Uint8Array.of(2,4,68,30)}),yes=value=>({ok:true,value})
function pair(){
 let receiver,sendCount=0
 const port=(raw)=>{const c=new EventTarget();Object.assign(c,{readyState:'open',send:x=>{sendCount++;raw.postMessage(x)}})
 raw.addEventListener('message',e=>c.dispatchEvent(new MessageEvent('message',{data:e.data})));raw.start();return c}
 const {port1,port2}=new MessageChannel(),one=port(port1),two=port(port2),received=[]
 const close=()=>{one.readyState='closed';two.readyState='closed';port1.close();port2.close();one.dispatchEvent(new Event('close'));two.dispatchEvent(new Event('close'))}
 const a=messageSession(one,'a',{},close),b=messageSession(two,'b',{acceptFile:o=>receiver?receiver(o):true,onFile:x=>received.push(x)},close)
 return {entry:{id:'selected-1',name:'该同事',peer:a},received,tx:()=>sendCount,a,b,setRecipient:f=>{receiver=f},close:()=>{a.close();b.close()}}
}
test('联系人 QR 与 NDEF 只携带短 ID；拒绝网址、空格及过长 ID',async()=>{
 for(const id of ['short', 'https://example','foo bar baz','x'.repeat(65)] )assert.equal((await nearby.getContactCard(id)).reason,'execution_failed')
 const c=(await nearby.getContactCard('selected-1')).value
 assert.equal(c.text,'sindremobile-contact:1:selected-1');assert.match(c.imageUri,/^data:image\/gif;base64,/)
 assert.ok(c.width>100);assert.deepEqual([...c.ndef.type],[84]);assert.deepEqual([...c.ndef.payload.slice(0,3)],[2,101,110])
 assert.equal(Buffer.from(c.ndef.payload.slice(3)).toString(),c.text)
})
test('扫码前冻结已确认的人和文件；接收者另行确认，才会收到相同字节',async()=>{
 const p=pair(),other=pair(),source=file(),contacts=[{...p.entry}],card=(await nearby.getContactCard(p.entry.id)).value
 const approvals=[];let challenge
 try{
   const op=nearby.scanSend(source,{contacts,read:async()=>{contacts[0].peer=other.a;source.bytes.fill(0);return yes(card.text)},
     confirm:c=>{approvals.push(c);return true}})
   p.setRecipient(x=>{challenge=x;return true});assert.ok((await op).ok)
   assert.deepEqual(approvals,[{id:p.entry.id,name:p.entry.name,file:{name:source.name,size:4}}])
   assert.deepEqual(challenge,{name:source.name,size:4});assert.deepEqual(p.received[0].bytes,file().bytes);assert.equal(other.received.length,0)
   p.setRecipient(()=>false);assert.equal((await nearby.scanSend(file(),{contacts:[p.entry],read:async()=>yes(card.text),confirm:()=>true})).reason,'permission_denied')
   assert.equal(p.received.length,1)
 }finally{p.close();other.close()}
})
test('只认所选联系人及 NFC Forum Text；允许 UTF16/重复记录，拒绝混入两个联系人或仅网址',async()=>{
 const p=pair(),r=(await nearby.getContactCard(p.entry.id)).value,wrong=(await nearby.getContactCard('another-1')).value
 let confirms=0
 const go=records=>nearby.touchSend(file(),{contacts:[p.entry],confirm:()=>{confirms++;return true},read:async o=>{assert.ok(o.signal instanceof AbortSignal);return yes(records)}})
 try{
   const text=r.text, le=Uint8Array.from([130,101,110,255,254,...Array.from(text,c=>[c.charCodeAt(0),0]).flat()])
   assert.ok((await go([r.ndef,{type:Uint8Array.of(84),payload:le}])).ok)
   assert.equal((await go([wrong.ndef])).reason,'unavailable');assert.equal((await go([wrong.ndef,r.ndef])).reason,'execution_failed')
   assert.equal((await go([{type:Uint8Array.of(85),payload:r.ndef.payload}])).reason,'execution_failed')
   assert.equal((await go([{type:Uint8Array.of(84),payload:Uint8Array.of(255,0xff)}])).reason,'execution_failed')
   assert.equal((await nearby.scanSend(file(),{contacts:[p.entry],confirm:()=>{throw Error('not reached')},read:async()=>yes('https://unrelated.invalid')})).reason,'execution_failed')
   assert.equal(confirms,1);assert.equal(p.received.length,1)
 }finally{p.close()}
})
test('无读头、未确认、伪冒会话、过期会话、重复目录、用户取消/超时均不传字节',async()=>{
 const p=pair(),contacts=[p.entry],card=(await nearby.getContactCard(p.entry.id)).value;let scans=0
 const read=async()=>{scans++;return yes(card.text)}, withRead={contacts,read,confirm:()=>true}
 try{
   assert.equal((await nearby.touchSend(file(),{contacts,confirm:()=>true})).reason,'unsupported')
   assert.equal((await nearby.scanSend(file(),{contacts,read})).reason,'permission_denied')
   assert.equal((await nearby.scanSend(file(),{...withRead,contacts:[p.entry,p.entry]})).reason,'execution_failed')
   assert.equal((await nearby.scanSend(file(),{...withRead,contacts:[{...p.entry,peer:{sendFile(){throw Error('no')}}}]})).reason,'unsupported')
   assert.equal((await nearby.scanSend({name:'../x',bytes:file().bytes},withRead)).reason,'execution_failed');assert.equal(scans,0)
   assert.equal((await nearby.scanSend(file(),{contacts,read,confirm:()=>false})).reason,'cancelled')
   assert.equal(scans,1);assert.equal(p.tx(),0)
   const c=new AbortController();let pending
   const op=nearby.touchSend(file(),{contacts,confirm:()=>true,signal:c.signal,read:o=>new Promise(resolve=>{pending={o,resolve}})})
   await new Promise(r=>setImmediate(r));c.abort();assert.equal((await op).reason,'cancelled');assert.ok(pending.o.signal.aborted);pending.resolve(yes([card.ndef]))
   assert.equal((await nearby.scanSend(file(),{...withRead,read:()=>new Promise(()=>{}),timeoutMs:5})).reason,'unavailable')
   p.close();assert.equal((await nearby.scanSend(file(),withRead)).reason,'unsupported');assert.equal(p.tx(),0);assert.equal(p.received.length,0)
 }finally{p.close()}
})
