// Development + consolidated acceptance: one public-API pass through all configured Tasks.
// Only public fixtures and local HTTP on 127.0.0.1. No mic, physical camera, cloud API or patient data.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFile,stat} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {createHash} from 'node:crypto'
import {stripTypeScriptTypes} from 'node:module'
import {dirname,join,basename} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {cards,getModelSource} from '../../src/ai/models/catalog.ts'

const root=fileURLToPath(new URL('../../',import.meta.url))
const sdk=Object.fromEntries(['vision','audio','text'].map(n=>[n,dirname(fileURLToPath(import.meta.resolve('@mediapipe/tasks-'+n)))]))
const fixtures=process.env.SINDRE_AI_FIXTURE_DIR
if(!fixtures)throw Error('Set SINDRE_AI_FIXTURE_DIR; see docs/AI_TASKS.md')
const assets=new Map()
for(const k of Object.keys(cards)){
  const {file,size,sha256}=getModelSource(k), disk=join(fixtures,file)
  const b=await readFile(disk)
  assert.equal(b.byteLength,size);assert.equal(createHash('sha256').update(b).digest('hex'),sha256)
  assets.set('/models/'+file,disk)
}
const hand=join(fixtures,'right_hands.jpg')
assert.equal(createHash('sha256').update(await readFile(hand)).digest('hex'),'4b5134daa4cb60465535239535f9f74c2842aba3aa5fd30bf04ef5678f93d87f')
assets.set('/qa/right_hands.jpg',hand)
const sources=new Set(['src/ai/models/catalog.ts','src/ai/models/web-store.ts','src/ai/vision/presets.ts','src/ai/vision/capture.ts','src/ai/vision/web-capture.ts',
  'src/ai/vision/web-tasks.ts','src/ai/web-language-audio.ts','src/ai/index.ts','src/ai/mediapipe-web.ts','src/platform/capability.ts'])
const logs=[]
const server=createServer(async(req,res)=>{
  try{
    if(req.method!=='GET'){res.writeHead(405);res.end();return}
    const path=new URL(req.url,'http://localhost').pathname
    if(path==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="connect-src &#39;self&#39;"><title>MediaPipe Tasks · isolated acceptance</title>');return}
    if(sources.has(path.slice(1))){
      res.setHeader('Content-Type','text/javascript');res.end(stripTypeScriptTypes(await readFile(join(root,path.slice(1)),'utf8')));return
    }
    let file=assets.get(path)
    if(!file){
      const match=/^\/sdk\/(vision|audio|text)\/(wasm\/)?([A-Za-z_0-9-]+\.(js|mjs|wasm))$/.exec(path)
      if(match)file=join(sdk[match[1]],match[2]??'',match[3])
    }
    if(!file){res.writeHead(404);res.end();return}
    res.setHeader('Content-Type',file.endsWith('.wasm')?'application/wasm':/\.m?js$/.test(file)?'text/javascript':file.endsWith('.jpg')?'image/jpeg':'application/octet-stream')
    res.setHeader('Content-Length',(await stat(file)).size)
    createReadStream(file).on('error',()=>res.destroy()).pipe(res)
  }catch{if(!res.headersSent)res.writeHead(404);res.end()}
})
await new Promise((y,n)=>{server.once('error',n);server.listen(0,'127.0.0.1',y)})
const origin='http://127.0.0.1:'+server.address().port
let browser
try{
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}})
  await ctx.route('**/*',r=>{if(new URL(r.request().url()).origin!==origin){logs.push('unexpected external URL');return r.abort()}return r.continue()})
  const page=await ctx.newPage();page.on('pageerror',e=>logs.push(e.message))
  await page.goto(origin)
  const report=await page.evaluate(async()=>{
    const {createWebVision}=await import('/src/ai/vision/web-tasks.ts')
    const {createWebLanguageAudio}=await import('/src/ai/web-language-audio.ts')
    const api=createWebVision(()=>import('/sdk/vision/vision_bundle.mjs'),{wasmRoot:'/sdk/vision/wasm',maxHands:2})
    const voice=createWebLanguageAudio({audioSDK:()=>import('/sdk/audio/audio_bundle.mjs'),textSDK:()=>import('/sdk/text/text_bundle.mjs'),
      textWasmRoot:'/sdk/text/wasm',audioWasmRoot:'/sdk/audio/wasm'})
    const pic=new Image;pic.src='/qa/right_hands.jpg';await pic.decode()
    const check=(r,name)=>{if(!r.ok)throw Error(name+':'+r.reason);return r.value}
    const result={}
    for(const name of ['detectHand','detectGesture','detectFace','getFaceLandmarks','detectPose','detectObject','segment','embed']){
      const now=performance.now(),out=check(await api.vision[name](pic),name)
      if(name==='detectHand' && (out.landmarks.length===0||out.landmarks[0].length!==21))throw Error('no expected 21 hand landmarks')
      if(name==='detectGesture' && !out.gestures?.length)throw Error('gesture groups missing')
      if(name==='segment' && (out.categories.length!==out.width*out.height||new Set(out.categories).size<1))throw Error('wrong mask')
      if(name==='embed' && !(out.embeddings[0].floatEmbedding?.length||out.embeddings[0].quantizedEmbedding?.length))throw Error('wrong vector')
      result[name]={ms:Math.round(performance.now()-now),handCount:out.landmarks?.length,shape:Object.keys(out)}
      await api.models.clearCache()
    }
    // No physical camera: a generated video from the same public fixture drives the real VIDEO graph.
    const canvas=document.createElement('canvas');canvas.width=pic.naturalWidth;canvas.height=pic.naturalHeight
    const c=canvas.getContext('2d');c.drawImage(pic,0,0)
    const stream=canvas.captureStream(8),video=document.createElement('video');video.srcObject=stream;video.muted=true;document.body.append(video)
    const paint=setInterval(()=>{c.drawImage(pic,0,0);c.fillStyle='#234';c.fillRect(Math.floor(performance.now()/100)%15,0,3,3)},120)
    let end
    try{
      await video.play();let resolve,reject
      const done=new Promise((yes,no)=>{resolve=yes;reject=no})
      let seen=0
      end=check(await api.vision.trackHand(r=>{if(r.landmarks.length && ++seen>=2)resolve()}, {video,maxFps:8,onError:m=>reject(Error(m))}),'track')
      const timeout=setTimeout(()=>reject(Error('no second tracked hand')),30000);try{await done}finally{clearTimeout(timeout)}
      end.stop();await end.finished;result.trackHand={processed:end.frames,borrowedSourceNotStopped:stream.getTracks()[0].readyState==='live'}
    }finally{end?.stop();clearInterval(paint);stream.getTracks().forEach(t=>t.stop());video.remove()}
    const first=check(await api.models.download('hand'),'download'), second=check(await api.models.download('hand'),'cached')
    result.diskCache={first:first.cached,second:second.cached,removed:await api.models.removeDownload('hand')}
    const samples=new Float32Array(32000);for(let i=0;i<samples.length;i++)samples[i]=.15*Math.sin(i*2*Math.PI*440/16000)
    result.audio=check(await voice.audio.classify({samples,sampleRate:16000}),'audio.classify').length
    const text=check(await voice.nlp.classify('This device works very well.'),'nlp.classify')
    result.text=text.classifications[0]?.categories.length
    const ve=check(await voice.nlp.embed('sample text'),'nlp.embed');result.textEmbed=ve.embeddings[0]?.floatEmbedding?.length??ve.embeddings[0]?.quantizedEmbedding?.length
    result.noSpeechModel=(await voice.speech.recognize({samples,sampleRate:16000})).reason
    await voice.models.clearCache();await api.models.clearCache()
    return result
  })
  assert.ok(report.trackHand.processed>=2&&report.trackHand.borrowedSourceNotStopped)
  assert.deepEqual(report.diskCache,{first:false,second:true,removed:true});assert.ok(report.audio&&report.text&&report.textEmbed)
  assert.deepEqual(logs,[]);console.log(JSON.stringify({engine:browser.version(),physicalDevice:false,report},null,2))
}finally{await browser?.close();await new Promise(y=>server.close(y))}
