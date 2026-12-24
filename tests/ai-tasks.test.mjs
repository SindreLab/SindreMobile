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

test('optional official Android SDK raises only the ephemeral host minimum', async()=>{
  const {matchMediaPipeAndroidSdk}=await import('../cli/mediapipe.mjs')
  for(const s of ['minSdkVersion rootProject.ext.minSdkVersion','minSdk = 32','minSdk 24']){
    const next=matchMediaPipeAndroidSdk('defaultConfig {\n  '+s+'\n}');assert.match(next,/minSdkVersion Math.max.*28/);if(s.includes('32'))assert.match(next,/32/)
  }
  assert.throws(()=>matchMediaPipeAndroidSdk('minSdk = hostSdk'),/Expo/)
})

test('optional Android host preserves shrinking and necessary SDK JNI/reflection/stack members', async()=>{
  const {configureMediaPipeAndroidSdk}=await import('../cli/mediapipe.mjs')
  const {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync}=await import('node:fs')
  const {join}=await import('node:path')
  const {tmpdir}=await import('node:os')
  const dir=mkdtempSync(join(tmpdir(),'sindre-mediapipe-r8-'))
  const gradle=join(dir,'app','build.gradle'),rules=join(dir,'app','proguard-rules.pro')
  const template='defaultConfig {\n  minSdkVersion rootProject.ext.minSdkVersion\n}\nrelease {\n  minifyEnabled enableMinifyInReleaseBuilds\n  proguardFiles getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro"\n}'
  try{
    mkdirSync(join(dir,'app'))
    writeFileSync(gradle,template)
    // Missing referenced rules file must not silently produce a broken release.
    assert.throws(()=>configureMediaPipeAndroidSdk(dir),/ENOENT/)
    assert.equal(readFileSync(gradle,'utf8'),template)
    writeFileSync(rules,'# existing host rule\n-keep class com.example.Existing { *; }\n')
    configureMediaPipeAndroidSdk(dir)
    const configured=readFileSync(gradle,'utf8'),keep=readFileSync(rules,'utf8')
    assert.match(configured,/minSdkVersion Math.max.*28/)
    assert.ok(configured.includes('minifyEnabled enableMinifyInReleaseBuilds'))
    assert.ok(configured.includes('proguardFiles getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro"'))
    assert.ok(keep.includes('-keep class com.example.Existing { *; }'))
    const official='-keep class * extends androidx.room.RoomDatabase { void <init>(); }'
    assert.equal(keep.split(official).length,2)
    const proto='-keepclassmembers class * extends com.google.protobuf.GeneratedMessageLite { <fields>; }'
    assert.equal(keep.split(proto).length,2)
    const caller='-keep class com.google.common.flogger.FluentLogger { public static com.google.common.flogger.FluentLogger forEnclosingClass(); }'
    const finder='-keep class com.google.common.flogger.backend.system.StackBasedCallerFinder { public java.lang.String findLoggingClass(java.lang.Class); }'
    assert.equal(keep.split(caller).length,2)
    assert.equal(keep.split(finder).length,2)
    // All five JNI contracts from the pinned SDK's framework/proguard.pgcfg.
    const framework=[
      '-keep public interface com.google.mediapipe.framework.* { public *; }',
      '-keep public class com.google.mediapipe.framework.Packet { public static *** create(***); public long getNativeHandle(); public void release(); }',
      '-keep public class com.google.mediapipe.framework.PacketCreator { *** releaseWithSyncToken(...); }',
      '-keep public class com.google.mediapipe.framework.MediaPipeException { <init>(int, byte[]); }',
      '-keep class com.google.mediapipe.framework.ProtoUtil$SerializedMessage { *; }',
    ]
    for(const rule of framework)assert.equal(keep.split(rule).length,2)
    assert.doesNotMatch(keep,/-dontobfuscate|-dontoptimize|-dontshrink|-keep\s+(?:public\s+)?class\s+com\.google\.(?:mediapipe|common\.flogger)\.(?:framework\.)?\*\*/)
    // Existing Room workaround from a prior host must not prevent adding the field rule,
    // nor should either rule be duplicated when the generated project is prepared again.
    writeFileSync(gradle,template)
    writeFileSync(rules,'# existing\n'+official+'\n')
    configureMediaPipeAndroidSdk(dir)
    const updated=readFileSync(rules,'utf8')
    assert.equal(updated.split(official).length,2)
    assert.equal(updated.split(proto).length,2)
    assert.equal(updated.split(caller).length,2)
    assert.equal(updated.split(finder).length,2)
    for(const rule of framework)assert.equal(updated.split(rule).length,2)
    writeFileSync(gradle,template)
    configureMediaPipeAndroidSdk(dir)
    assert.equal(readFileSync(rules,'utf8'),updated)
    // A future changed Expo ProGuard path must fail rather than silently dropping the rule.
    writeFileSync(gradle,template.replace('proguard-rules.pro','other.pro'))
    assert.throws(()=>configureMediaPipeAndroidSdk(dir),/未引用/)
    assert.equal(readFileSync(rules,'utf8'),updated)
  }finally{rmSync(dir,{recursive:true,force:true})}
})

test('native text/audio: deny invalid values before reading models; verified cache is released',async()=>{
  const {bindNativeLanguageAudio}=await import('../src/ai/native/language-audio.ts')
  let loads=0,opens=0,closes=0;let ok=false
  const d='0'.repeat(64),asset=key=>({id:key,version:'test',license:'test',size:1,sha256:d,load:async()=>{loads++;return new Uint8Array([2])}})
  const b={supported:()=>true,readModel:()=>assert.fail(),sha256:async()=>d,openTask:async k=>{opens++;return k},close:async()=>{closes++},
    runText:async (k,v)=>k==='text'?{classifications:[{headIndex:0,headName:'',categories:[]}]}:{embeddings:[{headIndex:0,headName:'',floatEmbedding:[0,1]}]},
    runAudio:async (k,v,rate)=>{assert.equal(rate,16000);assert.equal(new DataView(v.buffer).getFloat32(0,true),-0.5);return []}}
  const a=bindNativeLanguageAudio(()=>b,{allowsUsageMetrics:()=>ok,models:{audio:asset('audio'),text:asset('text'),textEmbed:asset('textEmbed')}})
  assert.equal((await a.nlp.classify('hello')).reason,'permission_denied')
  assert.equal((await a.audio.classify({samples:new Float32Array([NaN]),sampleRate:16000})).ok,false)
  assert.equal(loads,0);ok=true
  assert.equal((await a.nlp.classify('')).ok,false)
  assert.equal((await a.nlp.classify('hello')).ok,true);assert.equal((await a.nlp.classify('again')).ok,true)
  assert.deepEqual((await a.nlp.embed('hello')).value.embeddings[0].floatEmbedding,[0,1])
  assert.equal((await a.audio.classify({samples:new Float32Array([-0.5]),sampleRate:16000})).ok,true)
  assert.equal(opens,3);assert.equal(loads,3);assert.equal((await a.models.clearCache()).ok,true);assert.equal(closes,3)
  assert.equal((await bindNativeLanguageAudio(()=>null).nlp.classify('hello')).reason,'unsupported')
})

test('offline voice does not ask for a permission or silently send input, cancellation drops a late result',async()=>{
  const {bindNativeSpeech}=await import('../src/ai/native/speech.ts')
  const {createNativeSpeech}=await import('../src/ai/speech-native.ts')
  assert.equal(await createNativeSpeech().getAccess('recognize'),'unsupported')
  assert.equal((await createNativeSpeech().synthesize('hello')).reason,'unsupported')
  let consent=false,access='permission_required',prompts=0,cancelled=[],released=0;const gate=defer(),started=defer()
  const bridge={requiresMetricsConsent:()=>true,access:async()=>access,requestAccess:async()=>{prompts++;access='ready';return access},
    recognize:async(id,bytes,rate,locale)=>{assert.equal(new DataView(bytes.buffer).getFloat32(0,true),0.25);assert.equal(rate,16000);assert.equal(locale,'en-US');started.resolve();return gate.promise},
    synthesize:async()=>({pcm:new Uint8Array([0,0,0,63]),sampleRateHz:24000}),cancel:async id=>{cancelled.push(id)},release:async()=>{released++}}
  const speech=bindNativeSpeech(()=>bridge,{language:'en-US',allowsUsageMetrics:()=>consent}),p={samples:Float32Array.of(.25),sampleRate:16000}
  assert.equal((await speech.recognize(p)).reason,'permission_denied')
  consent=true;assert.equal((await speech.recognize(p)).reason,'permission_denied');assert.equal(prompts,0)
  assert.equal(await speech.requestAccess(),'ready');assert.equal(prompts,1)
  const ac=new AbortController(),job=speech.recognize(p,{signal:ac.signal});await started.promise;ac.abort()
  assert.equal((await job).reason,'cancelled');assert.equal(cancelled.length,1);gate.resolve({text:'late',segments:[]})
  const output=await speech.synthesize('hello');assert.equal(output.value.sampleRateHz,24000);assert.deepEqual([...output.value.samples],[.5])
  assert.equal((await speech.synthesize('',{})).reason,'unavailable')
  assert.equal((await speech.recognize({samples:Float32Array.of(Infinity),sampleRate:16000})).reason,'unavailable')
  await speech.release();assert.equal(released,1)
})

test('offline voice opt in stages only validated application assets; invalid metadata leaves no module',async()=>{
  const {stageSpeech}=await import('../cli/stage-speech.mjs'),fs=await import('node:fs/promises'),{join}=await import('node:path'),{tmpdir}=await import('node:os')
  const {createHash}=await import('node:crypto'),root=new URL('../',import.meta.url),temp=await fs.mkdtemp(join(tmpdir(),'sindre-speech-contract-'))
  try{
    const host=join(temp,'plain'),bad=join(temp,'bad'),good=join(temp,'good'),model=Uint8Array.of(17,23,54),dir=join(temp,'weights')
    const project=(await import('node:url')).fileURLToPath(root);await fs.mkdir(dir)
    assert.equal(stageSpeech(project,host,{}),false);await assert.rejects(fs.stat(host),{code:'ENOENT'})
    const meta={file:'custom.task',size:3,sha256:'0'.repeat(64),license:'test fixture only'}
    await fs.writeFile(join(dir,'speech.json'),JSON.stringify({recognize:meta}));await fs.writeFile(join(dir,'custom.task'),model)
    assert.throws(()=>stageSpeech(project,bad,{SINDRE_SPEECH_MODELS:dir}));await assert.rejects(fs.stat(bad),{code:'ENOENT'})
    meta.sha256=createHash('sha256').update(model).digest('hex')
    await fs.writeFile(join(dir,'speech.json'),JSON.stringify({recognize:meta}))
    assert.equal(stageSpeech(project,good,{SINDRE_SPEECH_MODELS:dir}),true)
    const assets=join(good,'modules/sindre-speech/android/src/main/assets/sindre_speech')
    assert.deepEqual([...await fs.readFile(join(assets,'recognize.task'))],[17,23,54])
    assert.deepEqual(JSON.parse(await fs.readFile(join(assets,'speech.json'),'utf8')),{recognize:{...meta,file:'recognize.task'}})
  }finally{await fs.rm(temp,{recursive:true,force:true})}
})
