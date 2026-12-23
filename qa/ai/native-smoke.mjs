// CI-only demo source generator: tests the real Expo JS entry without adding UI to the product.
import { deflateSync } from 'node:zlib'
import { writeFileSync,readFileSync } from 'node:fs'
import { resolve,join } from 'node:path'

// Independent synthetic images. No camera, personal file, network input or new PNG dependency.
const pack = n => {const b=Buffer.alloc(4);b.writeUInt32BE(n>>>0);return b}
function chunk(type, data) {
  const t=Buffer.from(type);let crc=0xffffffff
  for(const v of Buffer.concat([t,data])){crc^=v;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}
  return Buffer.concat([pack(data.length),t,data,pack(~crc)])
}
function image(mode) {
  const w=24,h=24,rows=[]
  for(let y=0;y<h;y++){
    const row=[0]; for(let x=0;x<w;x++){ const z=((x>>2)^(y>>2))&1;row.push(...(mode?[z*255,128,(1-z)*255]:[200,5,5]))}
    rows.push(...row)
  }
  return [...Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',Buffer.concat([pack(w),pack(h),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(Buffer.from(rows))),chunk('IEND',Buffer.alloc(0))])]
}
const host=process.argv[2]
if (!host) throw Error('usage: node qa/ai/native-smoke.mjs /temporary/Expo/index.js')
const fixture=process.argv[3]?Array.from(readFileSync(join(process.argv[3],'right_hands.jpg'))):null
const demo=`import { registerRootComponent, requireOptionalNativeModule } from 'expo'
import React, {useEffect,useState} from 'react'
import {Platform,Settings,Text,View} from 'react-native'
import {createNativeMediaPipeAI,createNativeVision} from 'sindremobile/ai/mediapipe-native'
import {HandTracker} from 'sindremobile/ai/trackers'
const handFixture=${JSON.stringify(fixture)}
const imageA=Uint8Array.from(${JSON.stringify(image(0))}),imageB=Uint8Array.from(${JSON.stringify(image(1))})
async function verify(){
  // Explicit, synthetic CI data. No real user or personal media is involved.
  const ai=createNativeMediaPipeAI({allowsUsageMetrics:()=>true})
  try{
    const native=requireOptionalNativeModule('SindreMediaPipe')
    if(!native?.supported())throw Error('module-unavailable')
    let buffer
    try{buffer=await native.readDefaultModel()}catch{throw Error('model-resource')}
    if(!(buffer instanceof Uint8Array)||buffer.length!==5434517)throw Error('model-bytes:'+Object.prototype.toString.call(buffer))
    if(await native.sha256(buffer)!=='bc2ffe19c1118de0c0c2a9088992da5589722656e0fba81421385300a4a34b16')throw Error('native-model-digest')
    let probe;try{probe=await native.open(buffer,3)}catch{throw Error('native-interpreter-open')}finally{if(probe)await native.close(probe)}
    const [ready,again]=await Promise.all([ai.models.preload(),ai.models.preload()])
    if(!ready.ok||!again.ok)throw Error('warmup:'+(ready.reason??again.reason??'unknown'))
    const a=await ai.vision.classify(imageA),b=await ai.vision.classify(imageB),a2=await ai.vision.classify(imageA)
    if(!a.ok||!b.ok||!a2.ok)throw Error('inference')
    if(!a.value.length||!b.value.length||a.value[0].categories.length!==3)throw Error('shape')
    for(const c of a.value[0].categories){if(!Number.isFinite(c.score)||!Number.isInteger(c.index))throw Error('category')}
    const x=JSON.stringify(a.value);if(x!==JSON.stringify(a2.value)||x===JSON.stringify(b.value))throw Error('output')
    const invalid=await ai.vision.classify(Uint8Array.of(0,1,2,3));if(invalid.ok)throw Error('bad-image')
  }finally{if(!(await ai.models.clearCache()).ok)throw Error('release')}
  if(ai.models.getAll()[0].state!=='idle')throw Error('leaked')
  if(handFixture){
    if(!HandTracker)throw Error('tracker-export')
    const tasks=createNativeVision({allowsUsageMetrics:()=>true}), im=Uint8Array.from(handFixture)
    try{
      for(const key of ['detectHand','detectGesture','detectFace','getFaceLandmarks','detectPose','detectObject','segment','embed']){
        const r=await tasks.vision[key](im);if(!r.ok)throw Error('vision-'+key+':'+r.reason)
        if(key==='detectHand' && r.value.landmarks?.[0]?.length!==21)throw Error('hand-landmarks')
        if(key==='segment' && (!r.value.categories||r.value.categories.length!==r.value.width*r.value.height))throw Error('category-mask')
        if(key==='embed' && !r.value.embeddings[0].floatEmbedding.length)throw Error('embedding')
        await tasks.models.clearCache()
      }
      let feed,frames=0,resolve,reject
      const done=new Promise((a,b)=>{resolve=a;reject=b})
      const live=await tasks.vision.trackHand(r=>{if(r.landmarks[0]?.length===21)frames++;if(frames===2)resolve()},{frames:{start(receive){feed=receive;return ()=>{feed=null}}},onError:()=>reject(Error('video'))})
      if(!live.ok)throw Error('video-open:'+live.reason)
      const tick=setInterval(()=>{if(feed)feed(im,Date.now())},200)
      const timeout=setTimeout(()=>reject(Error('video-timeout')),15000)
      try{await done}finally{clearTimeout(timeout);clearInterval(tick);live.value.stop();await live.value.finished}
    }finally{await tasks.models.clearCache()}
  }
}
function App(){const [message,set]=useState('AI WAITING');useEffect(()=>{let live=true;verify().then(()=> 'AI VERIFIED',e=>'AI FAILED: '+e.message).then(m=>{if(live){set(m);if(Platform.OS==='ios')Settings.set({sindreNativeAiSmoke:m})}});return()=>{live=false}},[])
return React.createElement(View,{style:{flex:1,justifyContent:'center'}},React.createElement(Text,{accessible:true,accessibilityLabel:message},message))}
registerRootComponent(App)`
writeFileSync(resolve(host),demo)
