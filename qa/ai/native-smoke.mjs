// CI-only demo source generator: tests the real Expo JS entry without adding UI to the product.
import { deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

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
const demo=`import { registerRootComponent } from 'expo'
import React, {useEffect,useState} from 'react'
import {Platform,Settings,Text,View} from 'react-native'
import {createNativeMediaPipeAI} from 'sindremobile/ai/mediapipe-native'
const imageA=Uint8Array.from(${JSON.stringify(image(0))}),imageB=Uint8Array.from(${JSON.stringify(image(1))})
async function verify(){
  // Explicit, synthetic CI data. No real user or personal media is involved.
  const ai=createNativeMediaPipeAI({allowsUsageMetrics:()=>true})
  try{
    const [ready,again]=await Promise.all([ai.models.preload(),ai.models.preload()])
    if(!ready.ok||!again.ok)throw Error('warmup')
    const a=await ai.vision.classify(imageA),b=await ai.vision.classify(imageB),a2=await ai.vision.classify(imageA)
    if(!a.ok||!b.ok||!a2.ok)throw Error('inference')
    if(!a.value.length||!b.value.length||a.value[0].categories.length!==3)throw Error('shape')
    for(const c of a.value[0].categories){if(!Number.isFinite(c.score)||!Number.isInteger(c.index))throw Error('category')}
    const x=JSON.stringify(a.value);if(x!==JSON.stringify(a2.value)||x===JSON.stringify(b.value))throw Error('output')
    const invalid=await ai.vision.classify(Uint8Array.of(0,1,2,3));if(invalid.ok)throw Error('bad-image')
  }finally{if(!(await ai.models.clearCache()).ok)throw Error('release')}
  if(ai.models.getAll()[0].state!=='idle')throw Error('leaked')
}
function App(){const [message,set]=useState('AI WAITING');useEffect(()=>{let live=true;verify().then(()=> 'AI VERIFIED',e=>'AI FAILED: '+e.message).then(m=>{if(live){set(m);if(Platform.OS==='ios')Settings.set({sindreNativeAiSmoke:m})}});return()=>{live=false}},[])
return React.createElement(View,{style:{flex:1,justifyContent:'center'}},React.createElement(Text,{accessible:true,accessibilityLabel:message},message))}
registerRootComponent(App)`
writeFileSync(resolve(host),demo)
