import {test} from 'node:test'
import assert from 'node:assert/strict'
import {nearby,configureNativeHttps} from 'sindremobile/connect'
const cert={label:'已核对的设备',fingerprint:'ab'.repeat(32),certificate:'-----BEGIN CERTIFICATE-----\nTQ==\n-----END CERTIFICATE-----',address:'127.0.0.1',port:53317}
const pick={name:'sample.bin',size:9_000_000,path:'content://documents/a'}
function mock(reply={status:200,json:JSON.stringify({sessionId:'session',files:{'selected-file':'token'}})},extra={}){
  let requests=0,uploads=0,stops=0,entry,retire=()=>{},progress=()=>{}
  const host={available:()=>true,foreground:()=>true,permission:async()=>true,onBackground:f=>{retire=f;return()=>{}},randomBytes:n=>new Uint8Array(n),
    getIdentity:async()=>({fingerprint:'cd'.repeat(32)}),sender:{
      open:async()=>{},prepare:async(id,meta)=>{requests++;entry=JSON.parse(meta);assert.equal(meta.includes('content://'),false);return reply},
      upload:async(id,session,token,uri,n)=>{uploads++;assert.equal(uri,pick.path);assert.equal(session,'session');assert.equal(token,'token');progress(id,n);return {status:200,bytes:n}},
      close:async()=>{stops++},progress:f=>{progress=f;return()=>{}},
    },...extra};configureNativeHttps(host)
  return {opts:{label:'我',to:cert,signal:new AbortController().signal,confirm:()=>true},get requests(){return requests},get uploads(){return uploads},get stops(){return stops},get entry(){return entry},bg:()=>retire()}
}
test('用户选择的文档不在准备时交出路径，完成需远端确认和实发长度',async()=>{
 const m=mock(),seen=[]; const r=await nearby.sendDocument(pick,{...m.opts,onProgress:(n,total)=>seen.push([n,total])})
 assert.deepEqual(r,{ok:true,value:{state:'received',bytes:pick.size}});assert.deepEqual(seen,[[pick.size,pick.size]])
 assert.equal(m.entry.files['selected-file'].size,pick.size);assert.equal(m.stops,1)
})
test('未同意、公共地址、退出、未知文件大小和对端免传均不打开源',async()=>{
 for(const to of [{...cert,address:'8.8.8.8'},{...cert,address:'example.com'}]){
   const m=mock();assert.equal((await nearby.sendDocument(pick,{...m.opts,to})).reason,'execution_failed');assert.equal(m.requests,0)}
 let m=mock();assert.equal((await nearby.sendDocument({...pick,size:undefined},m.opts)).reason,'execution_failed')
 assert.equal((await nearby.sendDocument(pick,{...m.opts,confirm:()=>false})).reason,'cancelled')
 for(const status of [204,403]){m=mock({status});assert.deepEqual((await nearby.sendDocument(pick,m.opts)).value,
   {state:status===204?'no_transfer_needed':'declined',bytes:0});assert.equal(m.uploads,0)}
 m=mock({status:200,json:'{}'});assert.equal((await nearby.sendDocument(pick,m.opts)).reason,'execution_failed');assert.equal(m.uploads,0)
 m=mock();let wake;const pending=nearby.sendDocument(pick,{...m.opts,confirm:()=>new Promise(r=>wake=r)});await Promise.resolve();m.bg();wake(true)
 assert.equal((await pending).reason,'cancelled');assert.equal(m.requests,0)
})
test('无平台宿主与后台单独返回；其他端不访问连接、文件',async()=>{
 for(const [opts,reason]of [[{available:()=>false},'unsupported'],[{foreground:()=>false},'unavailable'],[{sender:undefined},'unsupported']]){
   const m=mock(undefined,opts);assert.equal((await nearby.sendDocument(pick,m.opts)).reason,reason);assert.equal(m.requests,0)}
})
