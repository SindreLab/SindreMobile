import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {bindNativeVisionTasks} from '../src/ai/native/vision.ts'
import {createNativeVision} from '../src/ai/mediapipe-native.ts'
import {createWebVision} from '../src/ai/vision/web-tasks.ts'
import {createWebLanguageAudio} from '../src/ai/web-language-audio.ts'

const wait=ms=>new Promise(r=>setTimeout(r,ms))
const defer=()=>{let resolve,reject;const promise=new Promise((r,e)=>{resolve=r;reject=e});return {promise,resolve,reject}}
function fixture(){
  const bytes=Uint8Array.of(4,8,15), hash=b=>createHash('sha256').update(b).digest('hex')
  const asset={id:'fixture',version:'1',license:'synthetic test bytes, not an ML model',size:3,sha256:hash(bytes),load:async()=>bytes}
  const calls=[],open=new Map();let allow=true,n=0,gate
  const bridge={supported:()=>true,sha256:async b=>hash(b),
    openVision:async (kind,_,video)=>{const id=String(++n);calls.push(['open',kind,video]);open.set(id,kind);return id},
    visionFrame:async (id,_,time)=>{calls.push(['frame',time]);if(gate)await gate;return {landmarks:[[time]],handedness:[],worldLandmarks:[]}},
    close:async id=>{assert.ok(open.delete(id));calls.push(['close',id])}}
  return {api:bindNativeVisionTasks(()=>bridge,{allowsUsageMetrics:()=>allow,models:{hand:asset}}),calls,open,block:p=>gate=p,revoke:()=>allow=false}
}
test('web, SSR, mini program, expo-without-module never invoke a task or access the camera',async()=>{
  const ai=createNativeVision();assert.equal((await ai.vision.detectHand(Uint8Array.of(3))).reason,'unsupported')
  const web=createWebVision(()=>{throw Error('unexpected import')});assert.equal((await web.vision.detectPose({})).reason,'unsupported')
  const text=createWebLanguageAudio();assert.equal((await text.nlp.classify('hello')).reason,'unsupported')
  assert.equal((await text.audio.classify({samples:new Float32Array([Infinity]),sampleRate:16000})).reason,'unavailable')
})
test('native single shot uses cache, respects revoked consent, and releases once',async()=>{
  const f=fixture(), input=Uint8Array.of(137)
  const [a,b,c]=await Promise.all([f.api.models.preload('hand'),f.api.vision.detectHand(input),f.api.vision.detectHand(input)])
  assert.ok(a.ok&&b.ok&&c.ok);assert.equal(f.calls.filter(x=>x[0]==='open').length,1)
  f.revoke();assert.equal((await f.api.vision.detectHand(input)).reason,'permission_denied')
  await f.api.models.clearCache();assert.equal(f.open.size,0)
})
test('native still capture does not invent an image; failed/error and cancellation have distinct outcomes',async()=>{
  const f=fixture();assert.equal((await f.api.vision.detectHand()).reason,'unsupported')
  assert.equal((await f.api.vision.trackHand(()=>{})).reason,'unsupported');assert.equal(f.calls.length,0)
})
test('one source, isolated video handle, finite increasing timestamps, backpressure and idempotent release',async()=>{
  const f=fixture(),clock=defer(),results=[];let feed,stops=0
  const begin=await f.api.vision.trackHand(r=>results.push(r.landmarks[0][0]),{maxFps:10,frames:{start(r){feed=r;return ()=>{stops++}}}})
  assert.ok(begin.ok);f.block(clock.promise);feed(Uint8Array.of(2),10);feed(Uint8Array.of(4),130)
  await wait(0);clock.resolve();await wait(5);feed(Uint8Array.of(4),130);await wait(5)
  feed(Uint8Array.of(4),130);feed(Uint8Array.of(4),135);feed(Uint8Array.of(4),NaN)
  assert.deepEqual(results,[10,130]);const s=begin.value;s.stop();s.stop();await s.finished
  assert.equal(stops,1);assert.equal(f.open.size,0);assert.deepEqual(s.stats(),{processed:2,dropped:4})
})
test('cancel while waiting for source permission, then close a late source exactly once',async()=>{
  const f=fixture(),started=defer(),permission=defer(),ac=new AbortController();let stop=0
  const promise=f.api.vision.trackHand(()=>assert.fail('unexpected callback'),{signal:ac.signal,frames:{start(){started.resolve();return permission.promise}}})
  await started.promise;ac.abort();assert.equal((await promise).reason,'cancelled')
  permission.resolve(()=>{stop++});await wait(5);assert.equal(stop,1);assert.equal(f.open.size,0)
})
