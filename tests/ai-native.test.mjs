import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createNativeMediaPipeAI } from 'sindremobile/ai/mediapipe-native'
import { bindNativeMediaPipe } from '../src/ai/native/adapter.ts'
import { stageMediaPipe } from '../cli/mediapipe.mjs'

const hash = data => createHash('sha256').update(data).digest('hex')
function fixture() {
  const bytes = Uint8Array.of(7,4,5)
  let allowed = false
  const calls = []
  const head = [{ headIndex:0, headName:'', categories:[{ index:3,score:1,categoryName:'fixture',displayName:'' }] }]
  const api = {
    supported:() => true, readDefaultModel:() => { throw Error('unexpected default') },
    sha256:async data => hash(data),
    open:async (data,n) => { assert.deepEqual(data,bytes); calls.push(['open',n]); return 'session' },
    classify:async (h,i) => { assert.equal(h,'session'); calls.push(['classify',i.length]); return head },
    close:async h => { assert.equal(h,'session'); calls.push(['close']) },
  }
  const model = { id:'test',version:'1',license:'test',size:bytes.length,sha256:hash(bytes),
    load:async () => { calls.push(['load']); return bytes } }
  return {calls, model, api, head, allow:v=>{allowed=v}, options:{ model, allowsUsageMetrics:()=>allowed } }
}

test('public export does not import Expo or touch an asset on unsupported platforms', async () => {
  const ai = createNativeMediaPipeAI()
  assert.equal((await ai.vision.classify(Uint8Array.of(1))).reason,'unsupported')
  assert.equal((await ai.models.preload()).reason,'unsupported')
  assert.equal(ai.models.getAll()[0].state,'idle')
})
test('requires actual metrics decision before prewarm; rechecks after revocation', async () => {
  const f=fixture(), ai=bindNativeMediaPipe(()=>f.api,f.options)
  assert.equal((await ai.models.preload()).reason,'permission_denied')
  assert.deepEqual(f.calls,[])
  f.allow(true)
  assert.equal((await ai.models.preload()).ok,true)
  f.allow(false)
  assert.equal((await ai.vision.classify(Uint8Array.of(1))).reason,'permission_denied')
  await ai.models.clearCache()       // release remains allowed after consent is withdrawn
  assert.deepEqual(f.calls,[['load'],['open',3],['close']])
})
test('concurrent public prewarm and classify share one native handle',async () => {
  const f=fixture(); f.allow(true)
  const ai=bindNativeMediaPipe(()=>f.api,f.options)
  const [hot,a,b] = await Promise.all([ai.models.preload(),ai.vision.classify(Uint8Array.of(0)),ai.vision.classify(Uint8Array.of(2))])
  assert.equal(hot.ok,true);assert.deepEqual(a.value,f.head);assert.deepEqual(b.value,f.head)
  assert.deepEqual(f.calls,[['load'],['open',3],['classify',1],['classify',1]])
  assert.equal((await ai.vision.classify(new Uint8Array())).reason,'execution_failed')
  assert.equal((await ai.vision.classify('https://example.invalid/a.png')).reason,'execution_failed')
  await ai.models.clearCache();await ai.models.clearCache()
  assert.deepEqual(f.calls.at(-1),['close']);assert.equal(f.calls.filter(x=>x[0]==='close').length,1)
})
test('corrupt custom model is rejected before native open; no accidental backend',async()=>{
  const f=fixture();f.allow(true)
  const ai=bindNativeMediaPipe(()=>f.api,{...f.options,model:{...f.model,sha256:'0'.repeat(64)}})
  assert.equal((await ai.models.preload()).reason,'execution_failed')
  assert.deepEqual(f.calls,[['load']])
  assert.throws(()=>bindNativeMediaPipe(()=>null,{maxResults:0}),/maxResults/)
})
test('host packaging is opt-in; a wrong model cannot partially stage a native module',()=>{
  const host=mkdtempSync(join(tmpdir(),'sindre-ai-test-'))
  try {
    assert.equal(stageMediaPipe('.',host,undefined),false)
    const model=join(host,'invalid.tflite');writeFileSync(model,Uint8Array.of(1))
    assert.throws(()=>stageMediaPipe('.',host,model),/大小/)
    assert.equal(existsSync(join(host,'modules')),false)
  } finally {rmSync(host,{recursive:true,force:true})}
})
