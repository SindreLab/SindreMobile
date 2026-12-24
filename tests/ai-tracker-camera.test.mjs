import {test} from 'node:test'
import assert from 'node:assert/strict'
import {openSnapshotSource,readOwnedCapture} from '../src/ai/vision/snapshot-source.ts'
import {projectOverlay} from '../src/ai/vision/tracker-layout.ts'
const wait=ms=>new Promise(r=>setTimeout(r,ms))
const deferred=()=>{let resolve;const promise=new Promise(yes=>{resolve=yes});return {resolve,promise}}
test('mount does not request permission or take a photo; disposed delayed frame is never sent',async()=>{
  const ready=deferred(),got=deferred(),late=deferred();let opens=0,stops=0,received=0,errors=0
  const source=openSnapshotSource({prepare:async()=>{opens++;await ready.promise},capture:async()=>{got.resolve();return late.promise},hide:()=>{stops++}},5)
  assert.equal(opens,0);const control=new AbortController()
  const pending=source.start(()=>received++,()=>errors++,control.signal)
  assert.equal(opens,1);ready.resolve();await pending;await got.promise
  control.abort();source.dispose();late.resolve(Uint8Array.of(1));await wait(6)
  assert.deepEqual([received,errors,stops],[0,0,1])
})
test('slow captures never overlap; each completed frame receives a strictly newer timestamp',async()=>{
  let busy=0,peak=0,events=[],closed=0;const done=deferred(),ctrl=new AbortController()
  const source=openSnapshotSource({prepare:async()=>{},async capture(){busy++;peak=Math.max(peak,busy);await wait(2);busy--;return Uint8Array.of(1)},hide:()=>closed++},1)
  const stop=await source.start((_,time)=>{events.push(time);if(events.length===2){ctrl.abort();done.resolve()}},()=>assert.fail('unexpected'),ctrl.signal)
  await done.promise;stop();assert.deepEqual([peak,closed],[1,1]);assert.ok(events[1]>events[0])
})
test('owned camera cache is cleaned on abort and invalid size, never for third-party files',async()=>{
 const opens=[],unlinks=[];const make=uri=>{opens.push(uri);return {exists:true,size:1,bytes:async()=>Uint8Array.of(1),delete:()=>unlinks.push(uri)}}
 const root='file:///private/cache',one=root+'/Camera/frame.jpg',signal=new AbortController()
 assert.deepEqual([...await readOwnedCapture(one,root,make,signal.signal,false)],[1]);assert.equal(unlinks.length,0)
 signal.abort();assert.equal(await readOwnedCapture(one,root,make,signal.signal,true),null);assert.equal(unlinks.length,1)
 for(const uri of ['file:///private/photos/gallery','file:///private/cache-other/no','https://bad.invalid/a','file:///private/cache/%2e%2e%2fphoto/x'])await assert.rejects(readOwnedCapture(uri,root,make,signal.signal,true))
 assert.equal(opens.length,2)
 const bad=()=>({exists:true,size:17*1024*1024,bytes:()=>{throw Error('must not read')},delete:()=>unlinks.push('bad')})
 await assert.rejects(readOwnedCapture(one,root,bad,new AbortController().signal,true));assert.equal(unlinks.at(-1),'bad')
})
test('native overlay respects contain, cover, mirror and missing dimensions',()=>{
 const pts=[{x:0,y:0},{x:.5,y:.5}],box=[{boundingBox:{originX:0,originY:0,width:50,height:50}}]
 const contain=projectOverlay({w:100,h:100},{width:200,height:100},pts,box,'contain',false,.8)
 assert.deepEqual(contain.boxes,[{x:0,y:25,w:25,h:25}]);assert.equal(contain.score,.8)
 const mirrored=projectOverlay({w:100,h:100},{width:200,height:100},pts,box,'contain',true,null)
 assert.deepEqual(mirrored.boxes,[{x:75,y:25,w:25,h:25}])
 const cover=projectOverlay({w:100,h:100},{width:200,height:100},pts,box,'cover',false,null)
 assert.deepEqual(cover.marks,[{x:50,y:50}]);assert.equal(cover.boxes.length,0)
 assert.deepEqual(projectOverlay({w:100,h:100},undefined,pts,box,'stretch',false,null).boxes,[])
})

import {buildAssetStore} from '../src/ai/models/asset-store.ts'
import {createNativeModelStore} from '../src/ai/models/native-store.ts'
import {createHash} from 'node:crypto'
test('H5/native common model manifest: verify before storing; next load offline, deletion cannot revive a delayed download',async()=>{
 const m=new Map(),value=Uint8Array.of(0,2,4),hash=b=>createHash('sha256').update(b).digest('hex')
 let reads=0;const later=deferred(),started=deferred()
 const driver={get:async a=>m.get(a.id),put:async(a,b)=>{m.set(a.id,b)},remove:async a=>m.delete(a.id)}
 const store=buildAssetStore('EXPO',()=>true,async(a,b)=>{if(b.length!==a.size||hash(b)!==a.sha256)throw Error('integrity')},driver,async()=>{m.clear();return true})
 const meta={id:'hand',version:'1',license:'test',size:3,sha256:hash(value),load:async()=>{reads++;return value}}
 const a=store.register(meta);assert.equal((await store.download('hand')).value.cached,false);assert.equal((await store.download('hand')).value.cached,true)
 assert.deepEqual([...await a.load(new AbortController().signal)],[0,2,4]);assert.equal(reads,1)
 store.register({...meta,id:'slow',load:async()=>{started.resolve();await later.promise;return value}})
 const pending=store.download('slow');await started.promise;await store.remove('slow');later.resolve()
 assert.equal((await pending).reason,'cancelled');assert.ok(!m.has('slow'))
 store.register({...meta,id:'bad',sha256:'f'.repeat(64)});assert.equal((await store.download('bad')).reason,'execution_failed');assert.ok(!m.has('bad'))
 assert.ok(await store.clearCache());assert.equal(m.size,0)
 const unavailable=createNativeModelStore();unavailable.register({...meta,id:'x'});assert.equal((await unavailable.download('x')).reason,'unsupported')
})
