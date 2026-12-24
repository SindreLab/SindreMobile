import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createResumeDownload,createBlobDownloadStore} from '../src/network/transfer/resume.ts'
import {createNativeResumeStore} from '../src/network/transfer/resume.native.ts'
import {grantedFile} from '../src/storage/file/expo-files.ts'
import {createSSEPOST,setEventSourceParser} from '../src/network/streaming-post.ts'
import {createSync} from '../src/sync/index.ts'
import {webrtc} from '../src/network/webrtc.ts'

const response=(status,headers,chunks)=>new Response(new ReadableStream({start(c){for(const part of chunks)c.enqueue(Uint8Array.from(part));c.close()}}),{status,headers})
const first=(chunks)=>response(200,{'content-length':'5','etag':'"v1"'},chunks)
const second=(chunks,start=2,etag='"v1"')=>response(206,{'content-length':String(5-start),'content-range':`bytes ${start}-4/5`,etag},chunks)
test('real response-body prefix, Range and If-Range resume never re-download prior bytes',async()=>{
 let count=0;const calls=[],progress=[]
 const task=createResumeDownload('https://fixture.example/model.ply',{platform:'H5',createStore:async()=>createBlobDownloadStore(),
   fetcher:async(_url,opt)=>{calls.push(opt);return ++count===1?first([[1,2]]):second([[3,4],[5]])}})
 const stopped=await task.resume();assert.equal(stopped.ok,false);assert.equal(task.getStatus().received,2)
 const done=await task.resume({onProgress:p=>progress.push(p.loaded)})
 assert.ok(done.ok);assert.equal(done.value.done,true);assert.deepEqual([...new Uint8Array(await done.value.file.blob.arrayBuffer())],[1,2,3,4,5])
 assert.deepEqual(calls[0].headers,{});assert.equal(calls[1].headers.Range,'bytes=2-');assert.equal(calls[1].headers['If-Range'],'"v1"')
 assert.deepEqual(progress,[4,5]);assert.equal((await task.resume()).value.file,done.value.file)
 assert.equal((await task.discard()).reason,'unavailable')
})
test('changed ETag, fallback 200 or wrong range preserve original partial; no splice corruption',async()=>{
 let n=0;const attempts=[first([[1,2]]),response(200,{'content-length':'5','etag':'"v2"'},[[6,7,8,9,10]]),
   second([[3,4,5]],2,'"v2"'),second([[2,3,4,5]],1),second([[3,4,5]])]
 const t=createResumeDownload('https://fixture.example/doc',{platform:'H5',createStore:async()=>createBlobDownloadStore(),fetcher:async()=>attempts[n++]})
 assert.equal((await t.resume()).ok,false)
 for(let i=0;i<3;i++){assert.equal((await t.resume()).reason,'unavailable');assert.equal(t.getStatus().received,2)}
 assert.deepEqual([...new Uint8Array(await (await t.resume()).value.file.blob.arrayBuffer())],[1,2,3,4,5])
})
test('pause deliberately retains committed prefix; discard deletes it; weak validator unsupported',async()=>{
 let run=0
 const t=createResumeDownload('https://fixture.example/doc',{platform:'H5',createStore:async()=>createBlobDownloadStore(),fetcher:async()=>{run++;return first([[1,2],[3,4,5]])}})
 const pause=await t.resume({onProgress:p=>{if(p.loaded===2)t.pause()}})
 assert.equal(pause.reason,'cancelled');assert.equal(t.getStatus().received,2);assert.equal((await t.discard()).ok,true);assert.equal(t.getStatus().state,'discarded')
 assert.equal((await t.resume()).reason,'unavailable');assert.equal(run,1)
 const noValidator=createResumeDownload('https://fixture.example/doc',{platform:'H5',createStore:async()=>{throw Error('must not write')},fetcher:async()=>response(200,{'content-length':'1','etag':'W/"v"'},[[1]])})
 assert.equal((await noValidator.resume()).reason,'unavailable')
})
test('Native FileHandle resumes by offset and hands out the existing authorization object',async()=>{
 let file,opened=[]
 class FakeFile{constructor(){file=this;this.uri='file:///fixture-cache/resume.part';this.data=[]}get size(){return this.data.length}create(){this.data=[]}
   open(mode){const self=this;let position=0;return{get offset(){return position},set offset(x){position=x},
     async writeBytes(b){opened.push(position);for(const value of b)self.data[position++]=value},close(){opened.push('closed')},
     async readBytes(n){const b=Uint8Array.from(self.data.slice(position,position+n));position+=b.length;return b}}}
   delete(){this.data=[]}}
 let n=0
 const t=createResumeDownload('https://fixture.example/doc',{platform:'RN',createStore:()=>createNativeResumeStore({Paths:{cache:'fixture'},File:FakeFile}),fetcher:async()=>++n===1?first([[1,2]]):second([[3,4,5]])})
 await t.resume();const r=await t.resume();assert.equal(r.ok,true);assert.deepEqual(file.data,[1,2,3,4,5]);assert.deepEqual(opened,[0,'closed',2,'closed'])
 assert.equal(grantedFile(r.value.file).file,file)
})
test('partial local write failure is not reported as resume-safe',async()=>{
 let size=0,wiped=false
 const t=createResumeDownload('https://fixture.example/doc',{platform:'RN',fetcher:async()=>first([[1,2]]),createStore:async()=>({
  size:async()=>size,open:async()=>({async append(){size++;throw Error('partial failed')},async close(){}}),
  async finish(){throw Error('must not expose')},async discard(){wiped=true;size=0}
 })})
 assert.equal((await t.resume()).ok,false);assert.equal(t.getStatus().state,'discarded');assert.equal(wiped,true)
})
test('explicit sync grant, cursor and ack validation, conflicts and commit once',async()=>{
 let allowed=false,network=0,commits=0,ack=false
 const sync=createSync({allowsSync:()=>allowed,local:{
  async pending(){return {cursor:'cursor1',changes:[{id:'a',value:1},{id:'b',value:2}]}},
  async commit(expected,r){commits++;assert.equal(expected.cursor,'cursor1');assert.deepEqual(r.acknowledged,['a']);return true}
 },remote:{async exchange(batch){network++;return{cursor:'cursor2',acknowledged:ack?['a']:['notSent'],changes:[{id:'remote',value:3}],conflicts:[{id:'b',reason:'version changed'}]}}}})
 assert.equal((await sync.start()).reason,'permission_denied');assert.equal(network,0)
 allowed=true;assert.equal((await sync.start()).reason,'execution_failed');assert.equal(commits,0)
 ack=true;const r=await sync.start();assert.equal(r.ok,true);assert.equal(commits,1);assert.equal(r.value.acknowledged,1);assert.equal(r.value.conflicts[0].id,'b')
})
test('sync.stop settles a slow remote call, late reply cannot commit or advance cursor',async()=>{
 let release,start,commits=0
 const began=new Promise(r=>start=r),s=createSync({allowsSync:()=>true,local:{async pending(){return{cursor:null,changes:[]}},async commit(){commits++;return true}},remote:{exchange(){start();return new Promise(r=>release=r)}}})
 const running=s.start();await began;s.stop();assert.equal((await running).reason,'cancelled')
 release({cursor:'after',acknowledged:[],changes:[],conflicts:[]});await Promise.resolve();assert.equal(commits,0)
})
test('SSE POST streams chunks to selected parser, UTF-8 boundary, single request and native gate',async()=>{
 const encoded=new TextEncoder().encode('你好');let opts,n=0,received=[],feed=[]
 const factory=config=>({feed(chunk){feed.push(chunk);config.onEvent({data:chunk,id:String(feed.length)})},reset(){}})
 setEventSourceParser(factory)
 try{
   const web=createSSEPOST({platform:'H5',fetcher:()=>async(_url,o)=>{n++;opts=o;return response(200,{'content-type':'text/event-stream'},[encoded.slice(0,2),encoded.slice(2)])}})
   const native=createSSEPOST({platform:'RN',native:true,fetcher:()=>async()=>{throw Error('do not call') }})
   assert.equal((await native.post('https://fixture.example/api',{x:2})).reason,'unsupported')
   const r=await web.post('https://fixture.example/api',{x:2},{onEvent:e=>received.push(e.data)})
   assert.equal(r.ok,true);assert.equal(n,1);assert.equal(opts.method,'POST');assert.equal(received.join(''),'你好');assert.equal(opts.redirect,'error')
   const refused=createSSEPOST({platform:'H5',fetcher:()=>async()=>response(200,{'content-type':'application/json'},[[1]])})
   assert.equal((await refused.post('https://fixture.example/api',{})).reason,'execution_failed')
 }finally{setEventSourceParser()}
})
test('SSE callback cancellation and no parser/default network',async()=>{
 let calls=0
 const web=createSSEPOST({platform:'H5',fetcher:()=>async()=>{calls++;throw Error('not configured')}})
 assert.equal((await web.post('https://fixture.example/api',{})).reason,'unsupported');assert.equal(calls,0)
 let ctl=new AbortController(),readerCancelled=false
 setEventSourceParser(config=>({feed(s){config.onEvent({data:s})},reset(){}}))
 try{const streaming=createSSEPOST({platform:'H5',fetcher:()=>async()=>new Response(new ReadableStream({start(c){c.enqueue(Uint8Array.of(65))},cancel(){readerCancelled=true}}),{headers:{'content-type':'text/event-stream'}})})
  const r=await streaming.post('https://fixture.example/api',{}, {signal:ctl.signal,onEvent:()=>ctl.abort()})
  assert.equal(r.reason,'cancelled');assert.equal(readerCancelled,true)
 }finally{setEventSourceParser()}
})
test('WebRTC uses an explicit existing data channel; actual open, sends and channel-only cleanup',async()=>{
 const listeners=new Map(),sent=[];let closed=0
 const channel={readyState:'connecting',bufferedAmount:0,binaryType:'blob',
   addEventListener(n,fn){listeners.set(n,fn)},removeEventListener(n,fn){assert.equal(listeners.get(n),fn);listeners.delete(n)},
   send(data){sent.push(data)},close(){closed++}}
 let passed
 const task=webrtc.connect({createDataChannel(label,options){passed=[label,options];return channel}},'business')
 channel.readyState='open';listeners.get('open')()
 const r=await task;assert.equal(r.ok,true);assert.deepEqual(passed,['business',{ordered:true}]);assert.equal(channel.binaryType,'arraybuffer')
 const received=[];r.value.subscribe(x=>received.push(x));listeners.get('message')({data:'ready'})
 assert.equal((await r.value.send('hello')).ok,true);assert.deepEqual(sent,['hello']);assert.deepEqual(received,['ready'])
 r.value.close();await r.value.finished;assert.equal(closed,1);assert.equal(listeners.size,0)
})
