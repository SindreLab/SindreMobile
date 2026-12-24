// CI-only demo source generator: tests the real Expo JS entry without adding UI to the product.
import { deflateSync } from 'node:zlib'
import { writeFileSync,readFileSync } from 'node:fs'
import { resolve,join,dirname } from 'node:path'

// Independent synthetic images. No camera, personal file, network input or new PNG dependency.
const pack = n => {const b=Buffer.alloc(4);b.writeUInt32BE(n>>>0);return b}
function chunk(type, data) {
  const t=Buffer.from(type);let crc=0xffffffff
  for(const v of Buffer.concat([t,data])){crc^=v;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}
  return Buffer.concat([pack(data.length),t,data,pack(~crc)])
}
function image(mode) {
  const w=224,h=224,rows=[]
  for(let y=0;y<h;y++){
    const row=[0]; for(let x=0;x<w;x++){ const dark=(((x>>4)+(y>>4))%2)===0;row.push(...(mode?(dark?[18,34,26]:[254,254,254]):[9,80,150]))}
    rows.push(...row)
  }
  return [...Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',Buffer.concat([pack(w),pack(h),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(Buffer.from(rows))),chunk('IEND',Buffer.alloc(0))])]
}
// The native bridge does not promise a stable dictionary key order.
function sameClasses(left,right){
  const normalize=heads=>heads.map(h=>({
    index:h.headIndex,name:h.headName??'',categories:h.categories.map(c=>({
      index:c.index,name:c.categoryName??'',label:c.displayName??'',score:c.score,
    })).sort((a,b)=>a.index-b.index||a.name.localeCompare(b.name)),
  })).sort((a,b)=>a.index-b.index||a.name.localeCompare(b.name))
  const a=normalize(left),b=normalize(right)
  return a.length===b.length&&a.every((h,i)=>h.index===b[i].index&&h.name===b[i].name&&h.categories.length===b[i].categories.length&&h.categories.every((c,j)=>{
    const d=b[i].categories[j];return c.index===d.index&&c.name===d.name&&c.label===d.label&&Number.isFinite(c.score)&&Number.isFinite(d.score)&&Math.abs(c.score-d.score)<=1e-5
  }))
}
const host=process.argv[2]
if (!host) throw Error('usage: node qa/ai/native-smoke.mjs /temporary/Expo/index.js')
const fixture=process.argv[3]?Array.from(readFileSync(join(process.argv[3],'right_hands.jpg'))):null
const demo=`import { registerRootComponent, requireOptionalNativeModule } from 'expo'
import React, {useEffect,useState} from 'react'
import {Platform,Settings,Text,View} from 'react-native'
import {createNativeMediaPipeAI,createNativeVision} from 'sindremobile/ai/mediapipe-native'
import {HandTracker} from 'sindremobile/ai/trackers'
import {createNativeLanguageAudio} from 'sindremobile/ai/language-audio-native'
import {createNativeSpeech} from 'sindremobile/ai/speech-native'
${sameClasses.toString()}
const handFixture=${JSON.stringify(fixture)}
const imageA=Uint8Array.from(${JSON.stringify(image(0))}),imageB=Uint8Array.from(${JSON.stringify(image(1))})
const report=(message)=>console.info('[SINDRE_NATIVE_AI_SMOKE] '+message)
async function verify(){
  report('stage speech')
  // Explicit, synthetic CI data. No real user or personal media is involved.
  const voice=createNativeSpeech({allowsUsageMetrics:()=>true}),availability=await voice.getAccess('recognize','en-US')
  if(!['ready','permission_required','permission_denied','unavailable','unsupported'].includes(availability))throw Error('speech-state')
  const voiceModule=requireOptionalNativeModule('SindreLocalSpeech');if(!voiceModule)throw Error('speech-module-unavailable')
  await voice.release()
  report('stage classification')
  const ai=createNativeMediaPipeAI({allowsUsageMetrics:()=>true})
  try{
    const native=requireOptionalNativeModule('SindreMediaPipe')
    if(!native?.supported())throw Error('module-unavailable')
    let buffer
    try{buffer=await native.readDefaultModel()}catch{throw Error('model-resource')}
    if(!(buffer instanceof Uint8Array)||buffer.length!==5434517)throw Error('model-bytes:'+Object.prototype.toString.call(buffer))
    if(await native.sha256(buffer)!=='bc2ffe19c1118de0c0c2a9088992da5589722656e0fba81421385300a4a34b16')throw Error('native-model-digest')
    let probe
    try{probe=await native.open(buffer,3)}
    catch(e){
      // CI only: model and all inputs are public pinned fixtures. Preserve the real SDK exception.
      const detail=String(e?.message??e).replace(/[\\r\\n]+/g,' ').slice(0,1200)
      throw Error('native-interpreter-open: '+detail)
    }finally{if(probe)await native.close(probe)}
    const [ready,again]=await Promise.all([ai.models.preload(),ai.models.preload()])
    if(!ready.ok||!again.ok)throw Error('warmup:'+(ready.reason??again.reason??'unknown'))
    const a=await ai.vision.classify(imageA),b=await ai.vision.classify(imageB),a2=await ai.vision.classify(imageA)
    if(!a.ok||!b.ok||!a2.ok)throw Error('inference')
    if(!a.value.length||!b.value.length||a.value[0].categories.length!==3)throw Error('shape')
    for(const c of a.value[0].categories){if(!Number.isFinite(c.score)||!Number.isInteger(c.index))throw Error('category')}
    if(!sameClasses(a.value,a2.value))throw Error('repeat-mismatch')
    if(sameClasses(a.value,b.value))throw Error('no-sensitivity-to-input')
    const invalid=await ai.vision.classify(Uint8Array.of(0,1,2,3));if(invalid.ok)throw Error('bad-image')
  }finally{if(!(await ai.models.clearCache()).ok)throw Error('release')}
  if(ai.models.getAll()[0].state!=='idle')throw Error('leaked')
  if(handFixture){
    if(!HandTracker)throw Error('tracker-export')
    const tasks=createNativeVision({allowsUsageMetrics:()=>true}), im=Uint8Array.from(handFixture)
    try{
      for(const key of ['detectHand','detectGesture','detectFace','getFaceLandmarks','detectPose','detectObject','segment','embed']){
        report('stage vision '+key)
        const r=await tasks.vision[key](im);if(!r.ok)throw Error('vision-'+key+':'+r.reason)
        if(key==='detectHand' && r.value.landmarks?.[0]?.length!==21)throw Error('hand-landmarks')
        if(key==='segment' && (!r.value.categories||r.value.categories.length!==r.value.width*r.value.height))throw Error('category-mask')
        if(key==='embed' && !r.value.embeddings[0].floatEmbedding.length)throw Error('embedding')
        await tasks.models.clearCache()
      }
      report('stage hand tracking')
      let feed,frames=0,resolve,reject
      const done=new Promise((a,b)=>{resolve=a;reject=b})
      const live=await tasks.vision.trackHand(r=>{if(r.landmarks[0]?.length===21)frames++;if(frames===2)resolve()},{frames:{start(receive){feed=receive;return ()=>{feed=null}}},onError:()=>reject(Error('video'))})
      if(!live.ok)throw Error('video-open:'+live.reason)
      const tick=setInterval(()=>{if(feed)feed(im,Date.now())},200)
      const timeout=setTimeout(()=>reject(Error('video-timeout')),15000)
      try{await done}finally{clearTimeout(timeout);clearInterval(tick);live.value.stop();await live.value.finished}
    }finally{await tasks.models.clearCache()}
    const language=createNativeLanguageAudio({allowsUsageMetrics:()=>true})
    try{
      report('stage text classification')
      const en=await language.nlp.classify('This is a helpful, positive message.')
      if(!en.ok||!en.value.classifications?.[0]?.categories?.length)throw Error('native-text-classification')
      report('stage text embedding')
      const ev=await language.nlp.embed('A short local example.')
      const vector=ev.ok?ev.value.embeddings?.[0]?.floatEmbedding:undefined
      if(!vector||vector.length!==512||!vector.every(Number.isFinite))throw Error('native-text-embedding')
      // Synthetic silence is only an input to the classifier; this does not exercise a microphone.
      report('stage audio classification')
      const av=await language.audio.classify({samples:new Float32Array(32768),sampleRate:16000})
      if(!av.ok||!av.value.length||!av.value[0]?.classifications?.[0]?.categories?.length)throw Error('native-audio-classification')
    }finally{await language.models.clearCache()}
  }
}
function App(){const [message,set]=useState('AI WAITING');useEffect(()=>{let live=true;verify().then(()=> 'AI VERIFIED',e=>'AI FAILED: '+e.message).then(m=>{if(live){set(m);report(m);if(Platform.OS==='ios')Settings.set({sindreNativeAiSmoke:m})}});return()=>{live=false}},[])
return React.createElement(View,{style:{flex:1,justifyContent:'center'}},React.createElement(Text,{accessible:true,accessibilityLabel:message},message))}
registerRootComponent(App)`
writeFileSync(resolve(host),demo)

// Android-only CI instrumentation. The product bridge and CLI are not changed in the committed tree.
// A synthetic test build still uses the identical classifier invocation and propagates its exception.
if(process.argv[4]==='--android-diagnostics'){
  const root=resolve(dirname(host),'../..')
  const bridge=join(root,'templates','mediapipe','android','src','main','java','app','sindre','mediapipe','SindreMediaPipeModule.kt')
  const cli=join(root,'cli','native.mjs')
  function replaceOnce(source,needle,replacement){
    if(source.split(needle).length!==2)throw Error('Android AI QA instrumentation target changed: '+needle.slice(0,150))
    return source.replace(needle,replacement)
  }
  const begin='    AsyncFunction("open") { bytes: ByteArray, maxResults: Int ->\n'
  const end='    }\n    AsyncFunction("classify")'
  const caught=`      } catch (failure: Throwable) {
        android.util.Log.e("SindreAIQANative", "Native AI open failed", failure)
        if (failure is ExceptionInInitializerError) {
          failure.exception?.let { android.util.Log.e("SindreAIQANative", "Initializer cause", it) }
        }
        throw failure
      }
`
  let source=readFileSync(bridge,'utf8')
  source=replaceOnce(source,begin,begin+'      try {\n')
  source=replaceOnce(source,end,caught+end)
  const anchor="  const apk = requireFile(join(project, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'))"
  const evidence=`  // QA only: preserve the actual release R8 evidence before the native temp project is removed.
  for(const file of ['configuration.txt','mapping.txt']){
    const input=join(project,'app','build','outputs','mapping','release',file)
    if(existsSync(input))cpSync(input,join(out,'qa-r8-'+file))
    else console.log('QA R8 evidence unavailable: '+file)
  }
`
  const command=replaceOnce(readFileSync(cli,'utf8'),anchor,evidence+anchor)
  writeFileSync(bridge,source)
  writeFileSync(cli,command)
}
