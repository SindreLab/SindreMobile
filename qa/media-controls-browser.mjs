// 开发自检：只使用 Chromium 虚拟麦克风及仓库既有试听媒体，不访问真实设备或外部网络。
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {spawnSync} from 'node:child_process'
import {chromium} from 'playwright-core'
const root=fileURLToPath(new URL('../',import.meta.url)),dir=await mkdtemp(join(tmpdir(),'sindre-media-controls-'))
const {build}=createRequire(import.meta.resolve('vite'))('esbuild')
await writeFile(join(dir,'entry.ts'),"export {createAudio} from "+JSON.stringify(join(root,'src/media/audio/session.ts'))+";export {browserAudio} from "+JSON.stringify(join(root,'src/media/audio/h5.ts'))+";export {video} from "+JSON.stringify(join(root,'src/media/editor/index.ts')))
await build({entryPoints:[join(dir,'entry.ts')],outfile:join(dir,'entry.js'),bundle:true,platform:'browser',format:'esm',target:'es2022'})
const sample=join(dir,'existing-audio.wav')
// 复用项目现有测试片自带的授权音轨作为虚拟麦克风输入。
assert.equal(spawnSync('ffmpeg',['-v','error','-i',join(root,'examples/media/check.mp4'),'-vn','-ar','48000','-ac','1','-c:a','pcm_s16le',sample]).status,0)
const srv=createServer(async(q,r)=>q.url==='/entry.js'?r.writeHead(200,{'content-type':'text/javascript'}).end(await readFile(join(dir,'entry.js'))):
  q.url==='/fixture.mp4'?r.writeHead(200,{'content-type':'video/mp4'}).end(await readFile(join(root,'examples/media/check.mp4'))):
  r.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><button id="start">Start</button><button id="play">Play</button>'))
srv.listen(0,'127.0.0.1');await once(srv,'listening');let browser
try{
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+sample,'--disable-dev-shm-usage']})
  const context=await browser.newContext({permissions:['microphone']}),page=await context.newPage(),origin='http://127.0.0.1:'+srv.address().port
  const external=[];page.on('request',r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('blob:'))external.push(r.url())});await page.goto(origin)
  await page.evaluate(async()=>{
    const {createAudio,browserAudio,video}=await import('/entry.js'),audio=createAudio(browserAudio)
    const delay=n=>new Promise(r=>setTimeout(r,n))
    let tracks=[]
    const real=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia=async (...args)=>{const stream=await real(...args);tracks=stream.getTracks();return stream}
    document.querySelector('#start').onclick=()=>{
      window.finished=(async()=>{
        let ready;const started=new Promise(r=>ready=r), result=audio.record({maxDurationMs:5000,onStart:ready})
        await started;await delay(450);const level=audio.getVolumeLevel();const pause=await audio.pauseRecording()
        await delay(400);const pausedLevel=audio.getVolumeLevel();const resume=await audio.resumeRecording()
        await delay(350);audio.stopRecording();const clip=await result
        let bytes=0;if(clip.ok){bytes=(await(await fetch(clip.value.uri)).blob()).size;clip.value.release()}
        return {level,pause,resume,pausedLevel,bytes,ended:tracks.every(t=>t.readyState==='ended')}
      })()
    }
    document.querySelector('#play').onclick=()=>{window.played=video.play('/fixture.mp4')}
  })
  await page.locator('#start').click();const stats=await page.evaluate(()=>window.finished)
  console.log('recording',JSON.stringify(stats));assert.ok(stats.level.ok&&stats.level.value>=0&&stats.level.value<=1);assert.ok(stats.pause.ok&&stats.resume.ok)
  assert.equal(stats.pausedLevel.reason,'unavailable');assert.ok(stats.bytes>0&&stats.ended)
  await page.locator('#play').click();await page.locator('dialog[open] video').waitFor();await page.locator('dialog video').evaluate(v=>{v.muted=true;return v.play()})
  const played=await page.evaluate(()=>window.played);assert.deepEqual(played,{ok:true,value:undefined})
  assert.equal(await page.locator('dialog').count(),0);assert.deepEqual(external,[])
  console.log(JSON.stringify({browser:browser.version(),virtualMicrophoneOnly:true,...stats,video:played.ok,externalRequests:external.length}))
}finally{await browser?.close();srv.closeAllConnections();await new Promise(done=>srv.close(done))}
