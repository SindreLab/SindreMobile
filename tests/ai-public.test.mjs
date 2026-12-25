import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ai,vision,speech,nlp,createAIWorkspace} from '../src/ai/public.ts'
import {createNativeVision,createNativeMediaPipeAI} from '../src/ai/mediapipe-native.ts'
import {createNativeLanguageAudio} from '../src/ai/language-audio-native.ts'
import {createNativeSpeech} from '../src/ai/speech-native.ts'
import {buildAssetStore} from '../src/ai/models/asset-store.ts'
const ok=value=>({ok:true,value})
test('root imports are stable and unbound/weapp never reach native/cloud/camera',async()=>{
 assert.equal(vision,ai.vision);assert.equal(speech,ai.speech);assert.equal(nlp,ai.nlp)
 const x=createAIWorkspace(), unbind=x.configure({platform:'weapp'})
 for(const output of await Promise.all([x.vision.detectHand(),x.vision.trackPose(()=>{throw Error('no frames')}),x.speech.recognize({samples:new Float32Array(0),sampleRate:16000}),x.nlp.embed('x'),x.models.preload('face')]))
   assert.equal(output.reason,'unsupported')
 unbind();assert.equal((await x.audio.classify({samples:new Float32Array(0),sampleRate:16000})).reason,'unsupported')
})
test('shared API routes web vs encoded images, validates input and keeps applications isolated',async()=>{
 const a=createAIWorkspace(),b=createAIWorkspace(),fn=a.vision.detectHand, calls=[]
 const mobile={platform:'native',vision:{vision:{detectHand:async frame=>{calls.push(frame);return ok({landmarks:[[]]})}}}}
 const leave1=a.configure(mobile)
 const jpeg=Uint8Array.of(0xff,0xd8)
 assert.deepEqual((await fn(jpeg)).value.landmarks,[[]]);assert.equal((await fn({})).reason,'unavailable')
 assert.equal((await b.vision.detectHand(jpeg)).reason,'unsupported')
 const web={platform:'h5',vision:{vision:{detectHand:async image=>{calls.push(image);return ok({landmarks:[]})}}}}
 const leave2=a.configure(web);leave1()
 assert.equal((await fn(jpeg)).reason,'unavailable')
 const canvas={};assert.deepEqual((await fn(canvas)).value.landmarks,[]);assert.deepEqual(calls,[jpeg,canvas])
 leave2();assert.equal((await fn(canvas)).reason,'unsupported')
})
test('tracker route propagates session/stop and never opens a different source on invalid configuration',async()=>{
 const a=createAIWorkspace(), events=[], result={landmarks:[]}
 a.configure({platform:'native',vision:{vision:{trackHand:async(cb,o)=>{events.push(o.frames);cb(result);return ok({stop:()=>events.push('stop'),finished:Promise.resolve()})}}}})
 assert.equal((await a.vision.trackHand(()=>{}, {preview:{}})).reason,'unavailable')
 assert.equal((await a.vision.trackHand(()=>{}, {maxFps:0})).reason,'unavailable')
 const ctrl=new AbortController();ctrl.abort()
 assert.equal((await a.vision.trackHand(()=>{}, {signal:ctrl.signal})).reason,'cancelled')
 const frames={};const r=await a.vision.trackHand(v=>events.push(v),{frames,maxFps:12})
 assert.equal(r.ok,true);r.value.stop();await r.value.finished;assert.deepEqual(events,[frames,result,'stop'])
})
test('actual optional adapter factories bind without a native binary; no fallback or fake successful inference',async()=>{
 const a=createAIWorkspace()
 a.configure({platform:'native',vision:createNativeVision(),classifier:createNativeMediaPipeAI(),language:createNativeLanguageAudio(),speech:createNativeSpeech()})
 assert.ok(a.models.getAll().some(x=>x.id==='hand'&&x.state==='idle'))
 for(const r of await Promise.all([a.models.preload('hand'),a.models.preload('classifier'),a.models.preload('text'),
  a.vision.classify(Uint8Array.of(0)),a.nlp.classify('hello'),a.nlp.embed('hello'),a.audio.classify({samples:Float32Array.of(.1),sampleRate:16000})]))assert.equal(r.reason,'unsupported')
 assert.equal((await a.models.preload('__proto__')).reason,'unavailable')
 assert.equal((await a.speech.recognize({samples:Float32Array.of(.1),sampleRate:16000})).reason,'unsupported')
})
test('registered-but-not-warm is observable, disk is opt-in, and the loader is returned to the actual engine',async()=>{
 const w=createAIWorkspace(),disk=new Map(),counts={clear:0,read:0}
 const assets=buildAssetStore('test',()=>true,async(a,b)=>assert.equal(a.size,b.byteLength),{get:async a=>disk.get(a.id),
   put:async(a,b)=>disk.set(a.id,b),remove:async a=>disk.delete(a.id)},async()=>{counts.clear++;disk.clear();return true})
 w.configure({platform:'h5',assets})
 const reg=w.models.register({id:'my-model',version:'1',license:'test',size:1,sha256:'a'.repeat(64),load:async()=>{counts.read++;return Uint8Array.of(1)}})
 assert.equal(reg.ok,true);assert.equal(w.models.getAll()[0].state,'registered')
 assert.equal((await w.models.download('my-model')).value.cached,false);assert.equal((await w.models.download('my-model')).value.cached,true)
 assert.deepEqual([...await reg.value.load(new AbortController().signal)],[1]);assert.equal(counts.read,1)
 await w.models.clearCache();assert.equal(disk.size,1);await w.models.clearCache({persistent:true});assert.equal(counts.clear,1)
 assert.equal((await w.models.remove('my-model')).value,false);assert.deepEqual(w.models.getAll(),[])
})
test('微信已配置的离线仓库可独立下载与释放；没有暗中调用推理/权限/公网',async()=>{
 const w=createAIWorkspace(),disk=new Map();let saves=0
 const assets=buildAssetStore('weapp-test',()=>true,async(a,b)=>assert.equal(a.size,b.length),{
   get:async a=>disk.get(a.id),put:async(a,b)=>{saves++;disk.set(a.id,b)},remove:async a=>disk.delete(a.id)},
   async()=>{const some=disk.size>0;disk.clear();return some})
 w.configure({platform:'weapp',assets})
 const asset={id:'hand',version:'local',license:'fixture',size:1,sha256:'a'.repeat(64),load:async()=>Uint8Array.of(1)}
 assert.equal(w.models.register(asset).ok,true);assert.equal((await w.models.download('hand')).ok,true)
 assert.equal((await w.models.preload('hand')).reason,'unsupported')
 assert.equal((await w.models.clearCache()).ok,true);assert.equal(disk.size,1)
 assert.equal((await w.models.clearCache({persistent:true})).ok,true);assert.equal(disk.size,0)
 assert.equal((await w.models.clearCache({persistent:true})).ok,true)
 assert.equal((await w.models.download('hand')).value.cached,false);assert.equal(saves,2)
})
test('磁盘不可用时不报告成功，也不先清除内存；主动释放包含已装配的原生语音',async()=>{
 const w=createAIWorkspace(),counts={release:0,disk:0}
 const assets=buildAssetStore('unavailable',()=>false,async()=>{},{
   get:async()=>undefined,put:async()=>{},remove:async()=>false},async()=>{counts.disk++;return false})
 w.configure({platform:'native',assets,speech:{release:async()=>{counts.release++}}})
 assert.equal((await w.models.clearCache({persistent:true})).reason,'unsupported')
 assert.deepEqual(counts,{release:0,disk:0})
 assert.equal((await w.models.clearCache()).ok,true);assert.equal(counts.release,1)
})
