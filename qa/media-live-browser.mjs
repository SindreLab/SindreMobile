// 只使用 Chromium 虚拟摄像头；默认不授权也不打开麦克风，不访问真实设备。
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
const root=fileURLToPath(new URL('../',import.meta.url)), dir=await mkdtemp(join(tmpdir(),'sindre-media-live-'))
const bundler=spawnSync(process.execPath,[join(root,'qa/media-editor-bundle.mjs'),'live',dir],{stdio:'inherit'});assert.equal(bundler.status,0)
const srv=createServer(async(q,r)=>q.url==='/live.js'?r.writeHead(200,{'content-type':'text/javascript'}).end(await readFile(join(dir,'live.js'))):r.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><video width="320" height="180" controls></video>'))
srv.listen(0,'127.0.0.1');await once(srv,'listening');let browser
try{browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio']})
  const context=await browser.newContext({permissions:['camera']}),page=await context.newPage(),origin='http://127.0.0.1:'+srv.address().port
  const external=[];page.on('request',r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('blob:'))external.push(r.url())});await page.goto(origin)
  const stats=await page.evaluate(async()=>{
    const {openWebCamera}=await import('/live.js'),v=document.querySelector('video')
    let frames=0,busy=0,maxBusy=0,shape=[],t=0
    const r=await openWebCamera(v,{maxFps:12,onFrame:async f=>{frames++;busy++;maxBusy=Math.max(busy,maxBusy);shape=[f.width,f.height,f.rgba.length];t=f.timeMs;await new Promise(done=>setTimeout(done,120));busy--}})
    if(!r.ok)throw new Error(r.reason+': '+r.message)
    const stream=v.srcObject,tracks=stream.getTracks(),session=r.value, clip=await session.record(1)
    if(!clip.ok)throw new Error(clip.reason+': '+clip.message)
    const bytes=Array.from(new Uint8Array(await clip.value.blob.arrayBuffer()));await clip.value.release()
    const again=session.record(3);session.stop();session.stop()
    return {bytes,frames,maxBusy,shape,validTime:t>0,mic:stream.getAudioTracks().length,tracksEnded:tracks.every(t=>t.readyState==='ended'),detached:v.srcObject===null,cancelled:(await again).reason,closed:session.closed}
  })
  const {bytes,...data}=stats;assert.ok(data.frames>0&&data.maxBusy===1);assert.ok(data.validTime);assert.equal(data.mic,0)
  assert.equal(data.shape[2],data.shape[0]*data.shape[1]*4);assert.ok(data.closed&&data.tracksEnded&&data.detached);assert.equal(data.cancelled,'cancelled');assert.deepEqual(external,[])
  const file=join(dir,'sample.webm');await writeFile(file,Buffer.from(bytes))
  const q=spawnSync('ffprobe',['-v','error','-show_entries','stream=codec_type,codec_name,width,height','-of','json',file],{encoding:'utf8'})
  assert.equal(q.status,0);const {streams}=JSON.parse(q.stdout);assert.equal(streams.length,1);assert.equal(streams[0].codec_type,'video')
  console.log(JSON.stringify({browser:browser.version(),...data,virtualCameraOnly:true,bytes:bytes.length,stream:streams[0],externalRequests:0}))
}finally{await browser?.close();srv.closeAllConnections();await new Promise(done=>srv.close(done))}
