import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createAIWorkspace} from '../src/ai/public.ts'
import {createTesseractOCR,createNativeOCR,createNativeDocumentScanner,createWebDocumentScanner,createRNNoiseDriver} from '../src/ai/optional-hosts.ts'

test('remote AI requires explicit service and permission; real incremental contract only',async()=>{
 const x=createAIWorkspace(),log=[],deltas=[];let permitted=false
 assert.equal((await x.chat({messages:[{role:'user',content:'fixture'}]})).reason,'unsupported')
 x.configure({platform:'weapp',extras:{allowsRemote:()=>permitted,service:{
  async chat(request,signal){log.push(['chat',request,signal.aborted]);return{text:'done',model:'fixture'}},
  async *stream(request,signal){log.push(['stream',request,signal.aborted]);yield 'a';await Promise.resolve();yield 'b'},
  async infer(request){log.push(['infer',request]);return {score:7}}
 }}})
 const input={messages:[{role:'user',content:'fixture',private:'not sent'}]}
 assert.equal((await x.chat(input)).reason,'permission_denied');assert.equal(log.length,0)
 permitted=true
 const r=await x.chat(input);assert.equal(r.value.text,'done');assert.deepEqual(log[0][1].messages,[{role:'user',content:'fixture'}])
 const stream=await x.stream(input,{onDelta:d=>deltas.push(d)});assert.equal(stream.value.text,'ab');assert.deepEqual(deltas,['a','b'])
 assert.deepEqual((await x.infer({model:'local-service',input:{x:3}})).value,{score:7})
})
test('stop remote stream even if transport is slow; no late callback',async()=>{
 const x=createAIWorkspace();const signal=new AbortController();let started,release,returned=0,received=0
 const begin=new Promise(r=>started=r)
 x.configure({platform:'h5',extras:{allowsRemote:()=>true,service:{stream(){return{
  [Symbol.asyncIterator](){return{next(){started();return new Promise(r=>release=r)},async return(){returned++;return{done:true}}}}
 }}}}})
 const pending=x.stream({messages:[{role:'user',content:'fixture'}]},{signal:signal.signal,onDelta:()=>received++})
 await begin;signal.abort();assert.equal((await pending).reason,'cancelled');release({value:'late',done:false});await Promise.resolve();assert.equal(received,0);assert.equal(returned,1)
})
test('OCR lazily reuses configured worker; no remote URL; same-origin assets only; releases',async()=>{
 const previous={document:globalThis.document,location:globalThis.location,Worker:globalThis.Worker}
 globalThis.document={head:{querySelectorAll:()=>[{httpEquiv:'content-security-policy',content:"connect-src 'self'"}]}}
 globalThis.location={href:'https://example.test/page',origin:'https://example.test'};globalThis.Worker=class {}
 try {
  let starts=0,closed=0,read=0
  const driver=createTesseractOCR(async (_l,_o,c)=>{starts++;assert.ok(c.workerPath.startsWith('https://example.test/'));return{
   async recognize(b){read++;assert.ok(b instanceof Blob);return {data:{text:'fixture'}}},async terminate(){closed++}
  }},{workerPath:'/ocr/worker.js',corePath:'/ocr/core',langPath:'/ocr/lang'})
  const x=createAIWorkspace();x.configure({platform:'h5',extras:{ocr:driver}})
  assert.equal((await x.ocr.scan('https://remote.example/image')).reason,'unavailable');assert.equal(starts,0)
  assert.equal((await x.ocr.preload()).ok,true)
  assert.equal((await x.ocr.scan(Uint8Array.of(1,2))).value.text,'fixture')
  assert.equal((await x.ocr.scan(new Blob(['fixture']))).ok,true)
  assert.deepEqual([starts,read],[1,2]);await x.ocr.close();assert.equal(closed,1)
 }finally{for(const [k,v] of Object.entries(previous)){if(v===undefined)delete globalThis[k];else globalThis[k]=v}}
})
test('native OCR accepts explicit local reference, not online image, and calls actual selected adapter',async()=>{
 let calls=[]
 const x=createAIWorkspace();x.configure({platform:'native',extras:{ocr:createNativeOCR({async recognize(uri){calls.push(uri);return{text:'document'}}})}})
 assert.equal((await x.ocr.scan({uri:'https://remote.example/a'})).reason,'unavailable')
 assert.equal((await x.ocr.scan({uri:'file:///authorized/a.jpg'})).value.text,'document')
 assert.deepEqual(calls,['file:///authorized/a.jpg'])
})
test('document scanner checks actual returned pages and distinguishes cancellation',async()=>{
 let stop=true,options
 const driver=createNativeDocumentScanner({async scanDocument(o){options=o;return stop?{status:'cancel'}:{status:'success',scannedImages:[btoa(String.fromCharCode(255,216,255))]}}},'base64')
 const x=createAIWorkspace();x.configure({platform:'native',extras:{document:driver}})
 assert.equal((await x.document.scan()).reason,'cancelled');stop=false
 const r=await x.document.scan({maxPages:2});assert.equal(r.ok,true);assert.deepEqual(r.value[0].bytes,Uint8Array.of(255,216,255));assert.equal(options.maxNumDocuments,2)
})
test('H5 document extraction uses selected SDK and real input canvas interface rather than pretending photo is a scan',async()=>{
 const old=globalThis.HTMLCanvasElement
 class Canvas{constructor(w,h){this.width=w;this.height=h}toBlob(fn){fn(new Blob([Uint8Array.of(8)]))}}
 globalThis.HTMLCanvasElement=Canvas
 try{
  const photo=new Canvas(50,40);let used
  const d=createWebDocumentScanner({extractPaper(input,w,h){used=input;return new Canvas(w,h)}},{width:10,height:20})
  const x=createAIWorkspace();x.configure({platform:'h5',extras:{document:d}})
  const r=await x.document.scan({image:photo});assert.equal(r.ok,true);assert.equal(used,photo);assert.equal(r.value[0].mime,'image/png')
 }finally{if(old===undefined)delete globalThis.HTMLCanvasElement;else globalThis.HTMLCanvasElement=old}
})
test('background removal routes actual segmentation and preserves original pixels and source alpha',async()=>{
 const x=createAIWorkspace(),source=Uint8Array.of(0),pixels=Uint8Array.of(10,20,30,255,40,50,60,90,70,80,90,255,1,2,3,255)
 const copy=Uint8Array.from(pixels);let called=0
 x.configure({platform:'native',vision:{vision:{async segment(i){assert.equal(i,source);called++;return{ok:true,value:{width:2,height:1,categories:Uint8Array.of(1,0)}}}}}})
 const r=await x.imageAI.removeBackground({source,width:4,height:1,rgba:pixels})
 assert.equal(r.ok,true);assert.equal(called,1);assert.deepEqual(pixels,copy);assert.deepEqual([...r.value.rgba],[10,20,30,255,40,50,60,90,70,80,90,0,1,2,3,0])
})
test('RNNoise numerical contract converts normalized PCM to PCM16, state destroy, no default engine',async()=>{
 const x=createAIWorkspace(),fixture={samples:Float32Array.of(.25,-.25,0),sampleRate:48000};let frames=0,closed=0
 assert.equal((await x.audio.denoise(fixture)).reason,'unsupported')
 x.configure({platform:'h5',extras:{denoise:createRNNoiseDriver(async()=>({frameSize:480,createDenoiseState:()=>({
  processFrame(f){frames++;assert.equal(f[0],8192);assert.equal(f.length,480);for(let i=0;i<f.length;i++)f[i]*=.5;return 0},
  destroy(){closed++}
 })}))}})
 const r=await x.audio.denoise(fixture);assert.equal(r.ok,true);assert.deepEqual([...r.value.samples],[.125,-.125,0]);assert.deepEqual([...fixture.samples],[.25,-.25,0]);assert.deepEqual([frames,closed],[1,1])
 assert.equal((await x.audio.denoise({...fixture,sampleRate:16000})).reason,'unavailable')
})

test('OCR cancelling a slow worker releases queue even if SDK recognition never settles',async()=>{
 const old={document:globalThis.document,location:globalThis.location,Worker:globalThis.Worker}
 globalThis.document={head:{querySelectorAll:()=>[{httpEquiv:'content-security-policy',content:"connect-src 'self'"}]}}
 globalThis.location={href:'https://example.test/',origin:'https://example.test'};globalThis.Worker=class {}
 try{
   let opened=0,closed=0,start
   const begun=new Promise(r=>start=r)
   const d=createTesseractOCR(async()=>{const n=++opened;return{recognize(){if(n===1){start();return new Promise(()=>{})}return Promise.resolve({data:{text:'ready'}})},async terminate(){closed++}}},{workerPath:'/worker.js',langPath:'/lang',corePath:'/wasm'})
   const a=createAIWorkspace();a.configure({platform:'h5',extras:{ocr:d}})
   const control=new AbortController();const pending=a.ocr.scan(Uint8Array.of(1),{signal:control.signal})
   await begun;control.abort();assert.equal((await pending).reason,'cancelled')
   const next=await a.ocr.scan(Uint8Array.of(2),{timeoutMs:500});assert.equal(next.value.text,'ready');await a.ocr.close()
   assert.deepEqual([opened,closed],[2,2])
 }finally{for(const[k,v]of Object.entries(old)){if(v===undefined)delete globalThis[k];else globalThis[k]=v}}
})

import {createHTTPAI} from '../src/ai/gateway.ts'
test('remote JSON gateway reuses injected P1 client and explicit route/options',async()=>{
 const seen=[];const x=createAIWorkspace();const service=createHTTPAI({async post(path,json,opts){seen.push({path,json,opts});return {text:'result'}}},{chatRoute:'/api/chat',idempotencyKey:()=> 'fixture-request'})
 x.configure({platform:'native',extras:{allowsRemote:()=>true,service}})
 assert.equal((await x.chat({messages:[{role:'user',content:'synthetic'}]})).value.text,'result');assert.equal(seen[0].path,'/api/chat');assert.equal(seen[0].opts.idempotencyKey,'fixture-request')
 assert.equal((await x.stream({messages:[{role:'user',content:'synthetic'}]})).reason,'unsupported')
})
