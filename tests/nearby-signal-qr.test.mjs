import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { nearby } from 'sindremobile/connect'

const signal=(type='offer',extra='A')=>'sindre-peer/2 '+JSON.stringify({type,code:'hash',sdp:[
  'v=0','m=application 9 UDP/DTLS/SCTP webrtc-datachannel','c=IN IP4 127.0.0.1',
  'a=candidate:1 1 udp 100 127.0.0.1 54321 typ host',
  'a=fingerprint:sha-256 '+Array(32).fill('AB').join(':'),'a=test-fixture:'+extra.repeat(930),'',
].join('\r\n')})
function fixtures(text){
 const hash=createHash('sha256').update(text,'ascii').digest('hex')
 const parts=text.match(/.{1,512}/g)
 return parts.map((part,i)=>'SMQ1/'+hash+'/'+(i+1)+'/'+parts.length+'/'+part)
}
test('一个源生成多页离线码，页码从 1 起，撤销后不可再读取',async()=>{
 const r=await nearby.getSignalCodes(signal(),'invite')
 assert.equal(r.ok,true);assert.ok(r.value.total>1)
 const first=r.value.page(1)
 assert.ok(first.ok);assert.match(first.value.imageUri,/^data:image\/gif;base64,/)
 assert.ok(first.value.width>=100);assert.equal(r.value.page(0).reason,'execution_failed')
 assert.equal(r.value.page(r.value.total+1).reason,'execution_failed')
 r.value.close();assert.equal(r.value.page(1).reason,'unavailable')
 assert.equal((await nearby.getSignalCodes('https://example.invalid','invite')).reason,'execution_failed')
 assert.equal((await nearby.getSignalCodes(signal('answer'),'invite')).reason,'execution_failed')
})
test('乱序和重扫只计一次，混入其他信令保留本次进度，全部到齐才返回完整结果',async()=>{
 const expected=signal(),pages=fixtures(expected),other=fixtures(signal('offer','B')),scan=nearby.createSignalScanner('invite')
 const a=await scan.add(pages.at(-1));assert.equal(a.value.received,1);assert.equal(a.value.signal,undefined)
 assert.equal((await scan.add(pages.at(-1))).value.received,1)
 assert.equal((await scan.add(other[0])).reason,'execution_failed')
 let found
 for(const text of pages.slice(0,-1)){const r=await scan.scanNext(async()=>({ok:true,value:text}));assert.ok(r.ok);found=r.value.signal}
 assert.equal(found,expected);assert.equal((await scan.add(pages[0])).reason,'unavailable')
})
test('损坏、计数越界和错误目标类型不可用；用户取消不自动重开相机',async()=>{
 const pages=fixtures(signal()),scan=nearby.createSignalScanner('invite')
 assert.equal((await scan.add('https://example.invalid')).reason,'execution_failed')
 assert.equal((await scan.add(pages[0].replace(/\/1\/\d+\//,'/1/99/'))).reason,'execution_failed')
 let calls=0
 assert.equal((await scan.scanNext(async()=>{calls++;return{ok:false,reason:'cancelled',message:'cancel'}})).reason,'cancelled');assert.equal(calls,1)
 for(const page of pages.slice(0,-1))assert.ok((await scan.add(page)).ok)
 const badLast=pages.at(-1).slice(0,-1)+'X'
 assert.equal((await scan.add(badLast)).reason,'execution_failed')
 assert.equal((await scan.add(pages.at(-1))).reason,'unavailable')
 const wrong=nearby.createSignalScanner('reply')
 for(const page of pages.slice(0,-1))assert.ok((await wrong.add(page)).ok)
 assert.equal((await wrong.add(pages.at(-1))).reason,'execution_failed')
})
test('关闭或过期后不接受迟到扫描；并行的操作不会重入相机',async()=>{
 const scan=nearby.createSignalScanner('invite');let yes
 const wait=scan.scanNext(()=>new Promise(resolve=>{yes=resolve}))
 assert.equal((await scan.scanNext(()=>{throw Error('unexpected')})).reason,'unavailable')
 scan.close();assert.equal((await wait).reason,'unavailable');yes({ok:true,value:fixtures(signal())[0]})
 const old=Date.now;try{
   const start=old.call(Date);Date.now=()=>start
   const control=nearby.createSignalScanner('invite'),pages=await nearby.getSignalCodes(signal(),'invite')
   Date.now=()=>start+300001
   assert.equal((await control.scanNext(()=>{throw Error('unexpected')})).reason,'unavailable')
   assert.equal(pages.value.page(1).reason,'unavailable')
 }finally{Date.now=old}
})
