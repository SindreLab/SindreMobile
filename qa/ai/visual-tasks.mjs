// Renders the real React component. The virtual camera is a procedurally drawn calibration target, not a recording.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFile,mkdir,mkdtemp} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {chromium} from 'playwright-core'
const root=fileURLToPath(new URL('../../',import.meta.url)),dir=await mkdtemp(join(tmpdir(),'sindre-vision-render-'))
const built=spawnSync('bun',['build',join(root,'qa/ai/tracker-view.tsx'),'--target=browser','--external=@mediapipe/tasks-vision','--define','process.env.NODE_ENV="production"','--outfile='+join(dir,'app.js')],{encoding:'utf8'})
if(built.status!==0)throw Error('Could not build QA entry: '+built.stderr)
const sdk=dirname(fileURLToPath(import.meta.resolve('@mediapipe/tasks-vision'))),out=join(root,'qa/ai/evidence/tasks')
await mkdir(out,{recursive:true})
const server=createServer(async(req,res)=>{try{
 if(req.method!=='GET'){res.writeHead(405);res.end();return}
 const p=new URL(req.url,'http://localhost').pathname
 if(p==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="connect-src &#39;self&#39;"><link rel="stylesheet" href="/tokens.css"><style>*{box-sizing:border-box}body{margin:0;background:var(--sm-field);color:var(--sm-ink);font-family:system-ui,sans-serif}</style><script type="importmap">{"imports":{"@mediapipe/tasks-vision":"/sdk/vision/vision_bundle.mjs"}}</script></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');return}
 let file=p==='/app.js'?join(dir,'app.js'):p==='/tokens.css'?join(root,'src/theme/tokens.css'):p==='/models/hand_landmarker.task'?join(process.env.SINDRE_AI_FIXTURE_DIR,'hand_landmarker.task'):p==='/sdk/vision/vision_bundle.mjs'?join(sdk,'vision_bundle.mjs'):null
 if(!file&&/^\/sdk\/vision\/wasm\/vision_wasm(?:_module)?_internal\.(wasm|js)$/.test(p))file=join(sdk,'wasm',p.split('/').pop())
 if(!file){res.writeHead(404);res.end();return}
 res.setHeader('content-type',file.endsWith('.wasm')?'application/wasm':file.endsWith('.css')?'text/css':/\.m?js$/.test(file)?'text/javascript':'application/octet-stream')
 res.end(await readFile(file))
}catch{if(!res.headersSent)res.writeHead(500);res.end()}})
await new Promise((y,n)=>{server.once('error',n);server.listen(0,'127.0.0.1',y)})
const origin='http://127.0.0.1:'+server.address().port
let browser
try{
 browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
 for(const config of [{width:390,theme:'light'},{width:360,theme:'dark'}]){
  const ctx=await browser.newContext({viewport:{width:config.width,height:780},colorScheme:config.theme,locale:'zh-CN',deviceScaleFactor:1,serviceWorkers:'block'})
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
  const page=await ctx.newPage();page.on('console',m=>{if(m.type()==='error')console.error('browser:',m.text().slice(0,300))});page.on('pageerror',e=>console.error('page:',e.message));page.on('response',r=>{if(r.status()>=400)console.error('HTTP',r.status(),new URL(r.url()).pathname)})
  await page.addInitScript(()=>{
    let timer,started=0,stopped=0
    window.qaCamera=()=>({started,stopped})
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
      started++;const c=document.createElement('canvas');c.width=480;c.height=360
      const pen=c.getContext('2d'),paint=()=>{pen.fillStyle='#273037';pen.fillRect(0,0,480,360);pen.lineWidth=.6;pen.strokeStyle='#46565b'
        for(let x=0;x<480;x+=30){pen.beginPath();pen.moveTo(x,0);pen.lineTo(x,360);pen.stroke()}
        for(let y=0;y<360;y+=30){pen.beginPath();pen.moveTo(0,y);pen.lineTo(480,y);pen.stroke()}
        pen.fillStyle='#bfcabf';pen.fillRect(106,82,268,196);pen.fillStyle='#344440';pen.fillRect(126,103,228,155);pen.strokeStyle='#dbede1';pen.lineWidth=2
        pen.beginPath();pen.arc(240,180,48,0,Math.PI*2);pen.stroke();pen.beginPath();pen.moveTo(178,180);pen.lineTo(302,180);pen.moveTo(240,118);pen.lineTo(240,242);pen.stroke()
        pen.fillStyle='#d9e7dc';pen.font='10px sans-serif';pen.fillText('SYNTHETIC  /  FRAME '+String(Math.floor(performance.now()/250)%999).padStart(3,'0'),133,245)}
      paint();timer=setInterval(paint,125);const stream=c.captureStream(8)
      for(const t of stream.getTracks()){const end=t.stop.bind(t);t.stop=()=>{if(t.readyState!=='ended')stopped++;clearInterval(timer);end()}}
      return stream}})
  })
  await page.goto(origin);await page.getByRole('button',{name:'开始',exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),config.width)
  assert.deepEqual(await page.evaluate(()=>window.qaCamera()),{started:0,stopped:0})
  await page.screenshot({path:join(out,'tracker-'+config.width+'-'+config.theme+'-idle.png')})
  await page.getByRole('button',{name:'开始',exact:true}).click()
  await page.getByRole('status').filter({hasText:'正在本机识别'}).waitFor({timeout:15000}).catch(async e=>{console.error('Status:',await page.getByRole('status').textContent(),'camera',await page.evaluate(()=>window.qaCamera()));throw e})
  await page.waitForFunction(()=>document.querySelector('video').currentTime>.5)
  await page.screenshot({path:join(out,'tracker-'+config.width+'-'+config.theme+'-active.png')})
  await page.getByRole('button',{name:'停止',exact:true}).click()
  await page.waitForFunction(()=>window.qaCamera().stopped===1)
  await ctx.close();console.log(config.theme,config.width,'idle / active / stopped; no physical camera')
 }
}finally{await browser?.close();await new Promise(y=>server.close(y))}
