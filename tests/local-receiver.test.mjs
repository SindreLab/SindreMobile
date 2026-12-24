import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash} from 'node:crypto'
import {createLocalReceiver} from 'sindremobile/connect'
const sender='AB'.repeat(32),self='CD'.repeat(32),wrong='EF'.repeat(32),base='/api/localsend/v2/'
const hash=x=>createHash('sha256').update(x).digest('hex')
const item=(id,bytes,sum=true)=>({id,fileName:id+'.bin',size:bytes.length,fileType:'application/octet-stream',sha256:sum?hash(bytes).toUpperCase():null})
const prepared=(items)=>({info:{protocol:'https',version:'2.2',alias:'对方自报姓名',fingerprint:wrong},files:Object.fromEntries(items.map(i=>[i.id,i]))})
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
