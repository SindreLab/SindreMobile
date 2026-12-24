import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash} from 'node:crypto'
import {createLocalReceiver} from 'sindremobile/connect'
const sender='AB'.repeat(32),self='CD'.repeat(32),wrong='EF'.repeat(32),base='/api/localsend/v2/'
const hash=x=>createHash('sha256').update(x).digest('hex')
const item=(id,bytes,sum=true)=>({id,fileName:id+'.bin',size:bytes.length,fileType:'application/octet-stream',sha256:sum?hash(bytes).toUpperCase():null})
const prepared=(items)=>({info:{protocol:'https',version:'2.2',alias:'对方自报姓名',fingerprint:sender},files:Object.fromEntries(items.map(i=>[i.id,i]))})
const request=(path,body,peerCertificate=sender)=>({method:'POST',path:base+path,peerCertificate,body})
const url=(pre,id)=>'upload?'+new URLSearchParams({sessionId:pre.sessionId,fileId:id,token:pre.files[id]})
function receiver(extra={}){
 const received=[],offers=[]
 const config={self:{fingerprint:self,label:'接收者',port:53317},from:{fingerprint:sender,label:'本机已核对的发送者'},
   confirm:r=>{offers.push(r);return true},onFile:f=>received.push(f),...extra}
 const r=createLocalReceiver(config);assert.ok(r.ok);return {ep:r.value,received,offers}
}
test('公开接收器使用 TLS 给出的联系人而非包内自报身份：明确同意子集、逐件验收、失效许可不再投递',async()=>{
 const b=Uint8Array.of(2,4,6,8),other=Uint8Array.of(1,3),p=receiver({confirm:r=>{assert.equal(r.from,'本机已核对的发送者');assert.deepEqual(r.files.map(i=>i.id),['b','one','two']);return ['two','b']}})
 try{
   const get=await p.ep.handle({...request('info'),method:'GET'});assert.equal(get.json.alias,'接收者');assert.equal(get.json.fingerprint,self)
   const propose=request('prepare-upload',prepared([item('b',b),item('one',other),item('two',other,false)]))
   assert.equal((await p.ep.handle({...propose,peerCertificate:wrong})).status,403)
   const result=await p.ep.handle(propose);assert.equal(result.status,200);const pre=result.json
   assert.deepEqual(Object.keys(pre.files).sort(),['b','two']);assert.notEqual(pre.files.b,pre.files.two)
   assert.equal(p.ep.prepareUploadBody(request(url(pre,'b'),undefined,wrong)).status,403)
   assert.equal(p.ep.prepareUploadBody(request(url(pre,'b'))).bytes,b.length)
   assert.equal((await p.ep.handle(request(url(pre,'b')+'&token=abc',b))).status,403)
   assert.equal((await p.ep.handle(request(url(pre,'b'),b))).status,200)
   assert.equal((await p.ep.handle(request(url(pre,'b'),b))).status,403)
   assert.equal((await p.ep.handle(request(url(pre,'two'),other))).status,200)
   assert.deepEqual(p.received.map(x=>[x.item.id,x.integrity,...x.bytes]),[['b','sha256',2,4,6,8],['two','tls_and_size',1,3]])
 }finally{p.ep.close()}
})
test('标准状态：不选择是204，否决是403；摘要不符422不落盘；不默许危险文件、协议或重复审批',async()=>{
 const data=Uint8Array.of(1,2,3),raw=prepared([item('selected',data)])
 for(const mode of [[],false,'malformed']){
   const p=receiver({confirm:()=>mode})
   try{const res=await p.ep.handle(request('prepare-upload',raw));assert.equal(res.status,mode===false?403:Array.isArray(mode)?204:400);assert.deepEqual(p.received,[])}finally{p.ep.close()}
 }
 const p=receiver()
 try{
   for(const name of ['../other','CON','other/child','file.']){const bad=structuredClone(raw);bad.files.selected.fileName=name;assert.equal((await p.ep.handle(request('prepare-upload',bad))).status,400)}
   const insecure=structuredClone(raw);insecure.info.protocol='http';assert.equal((await p.ep.handle(request('prepare-upload',insecure))).status,400)
   const mismatch=structuredClone(raw);mismatch.info.fingerprint=wrong
   assert.equal((await p.ep.handle(request('register',mismatch.info))).status,403)
   assert.equal((await p.ep.handle(request('prepare-upload',mismatch))).status,403)
   assert.equal(p.offers.length,0)
   const result=await p.ep.handle(request('prepare-upload',raw));assert.equal((await p.ep.handle(request('prepare-upload',raw))).status,409)
   assert.equal((await p.ep.handle(request(url(result.json,'selected'),Uint8Array.of(1,2,4)))).status,422)
   assert.deepEqual(p.received,[]);assert.equal(p.ep.prepareUploadBody(request(url(result.json,'selected'))).status,403)
 }finally{p.ep.close()}
})
test('离线/取消/超时与回调失败不能冒充完成：迟到审批不签发、关闭后整机不可用',async()=>{
 const eof=Uint8Array.of(8),body=prepared([item('f',eof)])
 let finish
 const p=receiver({confirm:(_,s)=>new Promise(resolve=>{finish={resolve,s}})})
 try{
   const ctl=new AbortController(),waiting=p.ep.handle({...request('prepare-upload',body),signal:ctl.signal})
   await new Promise(r=>setImmediate(r));ctl.abort();assert.equal((await waiting).status,409);assert.ok(finish.s.aborted);finish.resolve(true)
   const another=p.ep.handle(request('prepare-upload',body));await new Promise(r=>setImmediate(r));p.ep.close();assert.equal((await another).status,409)
   assert.equal((await p.ep.handle({...request('info'),method:'GET'})).status,403)
 }finally{p.ep.close()}
 const broken=receiver({onFile:()=>{throw Error('not stored')}})
 try{const pre=(await broken.ep.handle(request('prepare-upload',body))).json
 assert.equal((await broken.ep.handle(request(url(pre,'f'),eof))).status,500);assert.equal(broken.ep.prepareUploadBody(request(url(pre,'f'))).status,403)}finally{broken.ep.close()}
 const held=setTimeout(()=>{},300)
 const expired=receiver({ttlMs:6,confirm:()=>new Promise(()=>{})})
 try{assert.equal((await expired.ep.handle(request('prepare-upload',body))).status,409)}finally{expired.ep.close();clearTimeout(held)}
})

test('流式接收只在逐文件批准后打开；核对总数和真实增量摘要再发布，未提交的数据撤销',async()=>{
 const piece=new Uint8Array(65536).fill(23),rounds=49,total=piece.length*rounds;
 const expected=createHash('sha256');for(let i=0;i<rounds;i++)expected.update(piece)
 const entry={id:'big',fileName:'drawing.bin',size:total,fileType:'application/octet-stream',sha256:expected.digest('hex')}
 const manifest=()=>prepared([entry]),state={writes:0,opened:0,committed:0,discarded:0}
 const config={open(){state.opened++;const d=createHash('sha256');return {
  write(part){d.update(part);state.writes++;assert.ok(part.byteLength<=65536)},sha256(){return d.digest('hex')},
  commit(){state.committed++},discard(){state.discarded++}}}}
 const p=receiver({stream:config})
 async function* parts(count,change=false){for(let i=0;i<count;i++)yield change&&i===2?new Uint8Array(piece.length):piece}
 try{
  const pre=(await p.ep.handle(request('prepare-upload',manifest()))).json,addr=request(url(pre,'big'))
  assert.equal(state.opened,0);assert.equal((await p.ep.handle({...addr,body:new Uint8Array(1)})).status,413)
  assert.equal((await p.ep.uploadStream({...addr,peerCertificate:wrong},parts(rounds))).status,403)
  assert.equal(state.opened,0);assert.equal((await p.ep.uploadStream(addr,parts(rounds))).status,200)
  assert.deepEqual(state,{writes:rounds,opened:1,committed:1,discarded:0});assert.equal(p.received.length,0)
  for(const [count,changed] of [[rounds,true],[rounds-1,false],[rounds+1,false]]){
   const id=(await p.ep.handle(request('prepare-upload',manifest()))).json
   assert.equal((await p.ep.uploadStream(request(url(id,'big')),parts(count,changed))).status,422)
  }
  assert.equal(state.committed,1);assert.equal(state.discarded,3)
  let read=0;const controller=new AbortController()
  async function* interrupted(){yield piece;read++;controller.abort();yield piece}
  const again=(await p.ep.handle(request('prepare-upload',manifest()))).json
  assert.equal((await p.ep.uploadStream({...request(url(again,'big')),signal:controller.signal},interrupted())).status,409)
  assert.equal(read,1);assert.equal(state.discarded,4);assert.equal(state.committed,1)
 }finally{p.ep.close()}
 const buffered=receiver();try{assert.equal((await buffered.ep.handle(request('prepare-upload',manifest()))).status,400)}finally{buffered.ep.close()}
})

test('原生文件必须是获准的同一件，单次认领；独立核对长度/摘要，取消后临时文件不能交付',async()=>{
  const bytes=Uint8Array.from([5,7,9]),manifest=prepared([item('sample',bytes)])
  const p=receiver({platformStorage:{}}),out={stored:0,discarded:0}
  const handle=()=>({size:bytes.length,sha256:hash(bytes),commit(){out.stored++},discard(){out.discarded++}})
  try{
    for(const [mode,status] of [['size',422],['hash',422],['cancelled',409],['correct',200]]){
      const pre=(await p.ep.handle(request('prepare-upload',manifest))).json,uri=url(pre,'sample')
      const ctl=new AbortController()
      assert.equal((await p.ep.uploadToStorage(request(uri+'&fileId=sample'),async()=>{throw Error('not reachable')})).status,403)
      const actual=await p.ep.uploadToStorage({...request(uri),signal:ctl.signal},async(item,signal,progress)=>{
        assert.equal(item.id,'sample');assert.equal(signal.aborted,false)
        assert.equal((await p.ep.uploadToStorage(request(uri),async()=>{throw Error('not reachable')})).status,409)
        progress(3);const file=handle()
        if(mode==='size')file.size=2
        if(mode==='hash')file.sha256='1'.repeat(64)
        if(mode==='cancelled')ctl.abort()
        return file
      })
      assert.equal(actual.status,status)
    }
    assert.deepEqual(out,{stored:1,discarded:3})
  }finally{p.ep.close()}
})
