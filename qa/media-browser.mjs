// 仅用隔离的 Chromium 虚拟麦克风和仓库合成片；不接触真实相机、麦克风或公网媒体。
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs'
import { resolve, sep, extname } from 'node:path'
import { chromium } from 'playwright-core'
const root=resolve(process.argv[2] || 'missing-media-build')
if (!existsSync(resolve(root,'fixtures/check.mp4'))) throw Error('先执行 node qa/media-build.mjs h5，再传入输出目录。')
const captures=process.argv[3] ? resolve(process.argv[3]) : undefined
if(captures)mkdirSync(captures,{recursive:true})
const types={'.html':'text/html;charset=utf-8','.css':'text/css','.js':'application/javascript','.mp4':'video/mp4'}
const server=createServer((req,res)=>{
  try {
    const p=decodeURIComponent(new URL(req.url,'http://localhost').pathname)
    const path=resolve(root,'.'+(p==='/'?'/index.html':p))
    if(!path.startsWith(root+sep)||!statSync(path).isFile())throw Error()
    const size=statSync(path).size; const hdr={'content-type':types[extname(path)]||'application/octet-stream','accept-ranges':'bytes'}
    const parts=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'')
    if(parts){
      const start=Number(parts[1]),end=parts[2]?Math.min(size-1,Number(parts[2])):size-1
      if(start>=size||end<start){res.writeHead(416).end();return}
      res.writeHead(206,{...hdr,'content-range':`bytes ${start}-${end}/${size}`,'content-length':end-start+1})
      createReadStream(path,{start,end}).pipe(res)
    }else{res.writeHead(200,{...hdr,'content-length':size});createReadStream(path).pipe(res)}
  }catch{res.writeHead(404).end()}
})
server.listen(0,'127.0.0.1');await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port;let browser
try{
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio']})
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true,
    reducedMotion:'reduce',colorScheme:'light',locale:'zh-CN'})
  const errors=[],external=[];const page=await context.newPage()
  page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000)
  await context.route('**/*',route=>{
    const u=new URL(route.request().url());if(u.protocol==='blob:'||u.protocol==='data:'||u.origin===origin)return route.continue()
    external.push(u.origin);return route.abort()
  })
  await page.addInitScript(()=>{
    const probe=window.__probe={requests:0,streams:[],clips:[],released:[],mode:'ok',late:null}
    const devices=navigator.mediaDevices,original=devices.getUserMedia.bind(devices)
    devices.getUserMedia=async options=>{
      probe.requests++
      if(!options.audio || options.video!==false)throw Error('测试拒绝相机访问：要求只取音频')
      if(probe.mode==='denied')throw new DOMException('synthetic denial','NotAllowedError')
      const stream=await original(options);probe.streams.push(stream)
      if(probe.mode==='hold')await new Promise(resolve=>{probe.late=resolve})
      return stream
    }
    const make=URL.createObjectURL.bind(URL),release=URL.revokeObjectURL.bind(URL)
    URL.createObjectURL=blob=>{const uri=make(blob);if(blob instanceof Blob && blob.type.startsWith('audio/'))probe.clips.push({size:blob.size,type:blob.type,uri});return uri}
    URL.revokeObjectURL=uri=>{probe.released.push(uri);release(uri)}
  })
  await page.goto(origin)
  const button=name=>page.getByRole('button',{name,exact:true})
  let pauseCaptured=false
  await button('开始录音').waitFor()
  assert.equal(await page.evaluate(()=>window.__probe.requests),0,'挂载时不能打开设备')
  // 即使交互通过，中文缺字的截图也不是可用视觉证据。以文案实际样式渲染各字形，拒绝相同的替代方框。
  const distinctGlyphs=await page.evaluate(async()=>{
    await document.fonts.ready
    const c=document.createElement('canvas');c.width=c.height=64
    const ctx=c.getContext('2d');ctx.font='40px '+getComputedStyle(document.querySelector('h1')).fontFamily
    const shape=char=>{ctx.clearRect(0,0,64,64);ctx.fillText(char,2,48);return c.toDataURL()}
    const missing=shape(String.fromCodePoint(0x10ffff));const shapes='媒体试音'.split('').map(shape)
    return shapes.every(s=>s!==missing) ? new Set(shapes).size : 0
  })
  assert.equal(distinctGlyphs,4,'标题中文渲染为缺字方框；请安装中文字体再验收')
  const video=page.getByLabel('合成测试片')
  await page.waitForFunction(()=>document.querySelector('video')?.readyState>=1)
  const meta=await video.evaluate(v=>[v.videoWidth,v.videoHeight,v.duration,v.paused,v.autoplay])
  assert.deepEqual(meta,[320,180,1.5,true,false])
  await video.focus();await video.press('Space')
  await page.waitForFunction(()=>document.querySelector('video')?.currentTime>0.1)
  await video.press('Space');assert.equal(await video.evaluate(v=>v.paused),true)
  if(captures)await page.screenshot({path:resolve(captures,'light-390.png')})
  async function recordAndKeep(){
    await button('开始录音').click();await button('完成录音').waitFor()
    await page.waitForTimeout(450)
    await button('暂停').click();await button('继续').waitFor()
    if(captures&&!pauseCaptured){await page.screenshot({path:resolve(captures,'light-390-paused.png')});pauseCaptured=true}
    await page.waitForTimeout(200);await button('继续').click();await button('暂停').waitFor()
    await page.waitForTimeout(350);await button('完成录音').click()
    await button('试听').waitFor()
    await page.getByText('录音已完成，可试听或保存',{exact:true}).waitFor()
    assert.ok(await page.evaluate(()=>window.__probe.streams.every(s=>s.getTracks().every(t=>t.readyState==='ended'))))
  }
  await recordAndKeep();await button('试听').click()
  await page.getByText('试听结束。',{exact:true}).waitFor()
  assert.ok(await page.evaluate(()=>window.__probe.clips.at(-1)?.size>0),'实际编码生成音频')
  await page.evaluate(()=>{window.__probe.mode='denied'})
  await button('开始录音').click();await page.getByText('未获得权限，请在直接点击后按系统提示操作。',{exact:true}).waitFor()
  assert.equal(await button('试听').isVisible(),true,'拒绝不销毁以前的录音')
  await page.evaluate(()=>{window.__probe.mode='hold'})
  await button('开始录音').click();await page.waitForFunction(()=>typeof window.__probe.late==='function')
  await button('取消').click();await page.getByText('已取消本次录音',{exact:true}).waitFor()
  await page.evaluate(()=>{window.__probe.late();window.__probe.mode='ok'})
  await page.waitForFunction(()=>window.__probe.streams.at(-1).getTracks().every(t=>t.readyState==='ended'))
  assert.equal(await page.evaluate(()=>window.__probe.clips.length),1,'取消后迟到的流不能生成文件')
  await page.setViewportSize({width:360,height:800});await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await button('开始录音').click();await button('完成录音').waitFor()
  if(captures)await page.screenshot({path:resolve(captures,'dark-360-recording.png')})
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  await page.getByText('已取消本次录音',{exact:true}).waitFor()
  assert.ok(await page.evaluate(()=>window.__probe.streams.at(-1).getAudioTracks().every(t=>t.readyState==='ended')))
  await recordAndKeep()
  const metrics=await page.evaluate(()=>({
    requests:window.__probe.requests,streams:window.__probe.streams.length,
    allTracksEnded:window.__probe.streams.every(s=>s.getTracks().every(t=>t.readyState==='ended')),
    encoded:window.__probe.clips.map(c=>({bytes:c.size,type:c.type})),
    replacedClipReleased:window.__probe.released.includes(window.__probe.clips[0].uri),
    overflow:document.documentElement.scrollWidth>window.innerWidth
  }))
  assert.equal(metrics.requests,5);assert.ok(metrics.allTracksEnded&&metrics.replacedClipReleased&&!metrics.overflow)
  assert.deepEqual(external,[]);assert.deepEqual(errors,[])
  console.log('MEDIA_H5_PASS',JSON.stringify({browser:browser.version(),synthetic:true,distinctTitleGlyphs:distinctGlyphs,video:meta.slice(0,3),...metrics}))
} finally { await browser?.close();server.close() }
