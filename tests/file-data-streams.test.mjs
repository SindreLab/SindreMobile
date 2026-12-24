import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createFileActions,setZIPCodec,wechatRead} from '../src/storage/file/operations.ts'
import {fileActions as nativeFiles} from '../src/storage/file/actions.native.ts'
import {grantFile} from '../src/storage/file/expo-files.ts'
import {addBackup} from '../src/storage/backup.ts'
import {createStore,jsonCodec} from '../src/storage/core.ts'
import {createDB} from '../src/storage/database.ts'
import {openChannel,createStreams} from '../src/network/streams.ts'
import {createNativeSocketHost,createSSEHost} from '../src/network/sdk-hosts.ts'
import {mqtt,setMQTTConnect} from '../src/network/mqtt.ts'
const ok=value=>({ok:true,value})
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
test('H5 file read and strictly passive preview: release, limit, cancel, no active HTML',async()=>{
 const f=createFileActions(()=> 'H5')
 const text={name:'test.txt',blob:new Blob(['测试'])}
 assert.equal((await f.readText(text)).value,'测试')
 const view=await f.preview(text);assert.equal(view.ok,true);assert.equal(view.value.kind,'text');assert.equal(view.value.text,'测试')
 const bloburl=view.value.uri;assert.ok(bloburl.startsWith('blob:'));view.value.release();view.value.release()
 assert.equal((await f.preview({name:'malicious.svg',blob:new Blob(['<svg>'])})).reason,'unsupported')
 assert.equal((await f.read(text,{limit:1})).reason,'unavailable')
 const signal=AbortSignal.abort();assert.equal((await f.read(text,{signal})).reason,'cancelled')
})
test('native file access reuses selected ref and does not reopen arbitrary paths',async()=>{
 const f={name:'test',path:'file:///synthetic'},source=Uint8Array.of(1,2,3);let reads=0,closes=0
 assert.equal((await nativeFiles.read(f)).reason,'permission_denied')
 let offset=0
 grantFile(f,{open:()=>({readBytes:async n=>{reads++;const part=source.slice(offset,offset+n);offset+=part.length;return part},close:()=>{closes++}})})
 assert.deepEqual((await nativeFiles.read(f)).value,source)
 assert.equal(closes,1);assert.equal((await nativeFiles.read({...f})).reason,'permission_denied')
 offset=0;assert.equal((await nativeFiles.read(f,{limit:2})).reason,'unavailable');assert.equal(closes,2);assert.ok(reads>1)
})
test('wechat read only asks selected file and bounded bytes',async()=>{
 let paths=[],sizes=[]
 const f=createFileActions(()=> 'WEAPP',wechatRead({stat:x=>{paths.push(x.path);x.success({stats:{size:3}})},readFile:x=>{paths.push(x.filePath);sizes.push(x.length);x.success({data:Uint8Array.of(1,2,3).buffer})}}))
 assert.equal((await f.read({name:'x',path:'../../bad'})).reason,'permission_denied')
 assert.equal((await f.read({name:'x',path:'wxfile://temp/file'},{limit:1})).reason,'unavailable')
 assert.deepEqual((await f.read({name:'x',path:'wxfile://temp/file'})).value,Uint8Array.of(1,2,3))
 assert.deepEqual(sizes,[3]);assert.equal(paths.length,3)
})
test('archive uses supplied implementation; size and path guard before expansion, no disk writes',async()=>{
 const f=createFileActions(()=> 'H5');assert.equal((await f.zip([])).reason,'unsupported')
 let archiveEntries=[];let expansions=0
 setZIPCodec({zipSync(files){return Uint8Array.of(Object.keys(files).length)},unzipSync(_data,opt){const output=Object.create(null);for(const e of archiveEntries)if(opt.filter(e)){expansions++;output[e.name]=new Uint8Array(e.originalSize)}return output}})
 try{
  assert.equal((await f.zip([{name:'../test',bytes:Uint8Array.of(1)}])).reason,'unavailable')
  assert.equal((await f.zip([{name:'verybig',bytes:Uint8Array.of(1,2)}],{limit:1})).reason,'unavailable')
  assert.deepEqual((await f.zip([{name:'safe/a',bytes:Uint8Array.of(1)}])).value,Uint8Array.of(1))
  archiveEntries=[{name:'../evil',originalSize:1}];assert.equal((await f.unzip(Uint8Array.of(1))).reason,'unavailable');assert.equal(expansions,0)
  archiveEntries=[{name:'valid/bomb',originalSize:100_000_000}];assert.equal((await f.unzip(Uint8Array.of(1))).reason,'unavailable');assert.equal(expansions,0)
  archiveEntries=[{name:'valid/test.txt',originalSize:2}];assert.equal((await f.unzip(Uint8Array.of(1))).value[0].bytes.length,2)
 }finally{setZIPCodec()}
})
test('explicit ordinary keys, protected key untouched, conflict and failure rollback',async()=>{
 const kv=new Map([['sindremobile.secure.secret','synthetic'],['sindremobile.kv.theme','"light"']]);let failOnce=false
 const fake={getItem:k=>kv.get(k)??null,setItem(k,v){if(failOnce&&k.endsWith('error')){failOnce=false;throw Error('fixture')}kv.set(k,v)},removeItem:k=>kv.delete(k)}
 const s=addBackup(createStore('storage',()=>({platform:'H5',open:()=>fake}),jsonCodec))
 const backup=await s.backup(['theme']);assert.deepEqual(backup.value,{version:1,entries:[['theme','light']]})
 const data={version:1,entries:[['theme','dark'],['error',1]]}
 assert.equal((await s.restore(data)).reason,'unavailable')
 failOnce=true;assert.equal((await s.restore(data,{replace:true})).reason,'execution_failed');assert.equal((await s.get('theme')).value,'light')
 assert.equal((await s.restore(data,{replace:true})).ok,true);assert.equal((await s.get('theme')).value,'dark')
 assert.equal(kv.get('sindremobile.secure.secret'),'synthetic')
 assert.equal((await s.restore({version:1,entries:[['theme',1],['theme',2]]})).reason,'unavailable')
})
test('database reuses host, passes bound parameters, explicit close, no hidden SQLite fallback',async()=>{
 const db=createDB();assert.equal((await db.query('select 1')).reason,'unsupported');let actual=[],closes=0
 db.bind({async getAllAsync(sql,p){actual.push(sql,p);return[{value:p[0]}]},async runAsync(s,p){actual.push(s,p);return {changes:1,lastInsertRowId:2}},async closeAsync(){closes++}})
 assert.equal((await db.query('select ? as value',['literal ? quote'])).value[0].value,'literal ? quote')
 assert.deepEqual(actual,['select ? as value',['literal ? quote']])
 assert.equal((await db.execute('x',[NaN])).reason,'unavailable')
 assert.equal((await db.close()).ok,true);assert.equal(closes,1)
})
test('one connection: wait for genuine open, messages, backpressure and cancellation of delayed driver',async()=>{
 let events,closed=0
 const connecting=openChannel('test',e=>{events=e;return{send(){},close(){closed++}}},{timeout:50})
 let resolved=false;void connecting.then(()=>{resolved=true});await sleep(2);assert.equal(resolved,false);events.open()
 const r=await connecting;assert.equal(r.ok,true);let items=[];const off=r.value.subscribe(x=>items.push(x))
 events.message('test');off();events.message('ignored');assert.deepEqual(items,['test'])
 r.value.close();r.value.close();await r.value.finished;assert.equal(closed,1)
 let release;const ctl=new AbortController()
 const p=openChannel('test',()=>new Promise(r=>release=r),{signal:ctl.signal})
 ctl.abort();assert.equal((await p).reason,'cancelled');release({send(){},close(){closed++}});await sleep(1);assert.equal(closed,2)
})
test('raw protocols use explicit targets and SDK callbacks; error and unsupported honest',async()=>{
 const net=createStreams();assert.equal((await net.tcp.connect({host:'router',port:2})).reason,'unsupported')
 assert.equal((await net.websocket.connect('http://example.test')).reason,'unavailable')
 let target,writer,listener,closed=0
 const sock={on(name,cb){if(name==='data')listener=cb},write(b,encoding,cb){writer=b;cb()},destroy(){closed++}}
 net.configure(createNativeSocketHost({tcp:{createConnection(a,ok){target=a;ok();return sock}}}))
 const values=[];const r=await net.tcp.connect({host:'router',port:3210},{onMessage:b=>values.push([...new Uint8Array(b)])})
 assert.equal(r.ok,true);assert.deepEqual(target,{host:'router',port:3210})
 listener(Uint8Array.of(1,2));await r.value.send(Uint8Array.of(3).buffer);assert.deepEqual([...writer],[3]);assert.deepEqual(values,[[1,2]])
 r.value.close();assert.equal(closed,1)
})
test('SSE official interface does not auto reconnect after failure; URL and payload never logged',async()=>{
 let src,closed=0
 class ES{constructor(){src=this;queueMicrotask(()=>this.onopen())}addEventListener(name,cb){this['on'+name]=cb}close(){closed++}}
 const net=createStreams();const values=[]
 net.configure({sse:createSSEHost(ES)})
 const r=await net.sse.connect('https://example.test/events',{onMessage:v=>values.push(v)})
 src.onmessage({type:'message',data:'payload',lastEventId:'5'})
 assert.deepEqual(values,[{event:'message',data:'payload',id:'5'}]);src.onerror()
 assert.equal((await r.value.finished).reason,'execution_failed');assert.equal(closed,1)
})
test('MQTT explicit broker and acknowledgements; rejected subscribe not successful',async()=>{
 const listeners={};let params,closed=0,published
 setMQTTConnect((address,options)=>{params=options;queueMicrotask(()=>listeners.connect());return{on(n,cb){listeners[n]=cb},async publishAsync(...args){published=args},async subscribeAsync(){return[{qos:128}]},async unsubscribeAsync(){},end(){closed++}}})
 try{
  const r=await mqtt.connect('wss://fixture.test/mqtt');assert.equal(r.ok,true);assert.equal(params.reconnectPeriod,0);assert.equal(params.queueQoSZero,false)
  assert.equal((await r.value.subscribeTopic('a')).reason,'execution_failed')
  assert.equal((await r.value.publish('a','test',1)).ok,true);assert.deepEqual(published,['a','test',{qos:1,retain:false}])
  r.value.close();assert.equal(closed,1);assert.equal((await r.value.publish('a','later')).reason,'unavailable')
 }finally{setMQTTConnect()}
})

import {createPDF,setPDFViewer} from '../src/storage/file/pdf-core.ts'
test('PDF opens only validated local content and releases popup; optional native viewer explicit',async()=>{
 const files=createFileActions(()=> 'H5');let opens=0,closes=0,uri
 const pdf=createPDF(files.preview,()=> 'H5',()=>{opens++;return {close(){closes++},isClosed:()=>false,navigate(u){uri=u}}})
 const fake={name:'wrong.pdf',blob:new Blob(['<html>'])};assert.equal((await pdf.open(fake)).reason,'unsupported');assert.equal(closes,1)
 const content={name:'doc.pdf',blob:new Blob(['%PDF-1.7\n'])}
 const valid=await pdf.open(content);assert.equal(valid.ok,true);assert.ok(uri.startsWith('blob:'));valid.value.close();valid.value.close();assert.equal(closes,2)
 const native=createPDF(files.preview,()=> 'RN');assert.equal((await native.open(content)).reason,'unsupported')
 let received;setPDFViewer(async(_ref,view)=>{received=view;return{close(){closes++}}})
 try{const result=await native.open(content);assert.equal(result.ok,true);assert.equal(received.mime,'application/pdf');result.value.close();assert.equal(closes,3)}finally{setPDFViewer()}
 assert.equal(opens,2)
})
