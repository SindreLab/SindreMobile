import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

// 独立临时浏览器 + 两个互不信任的上下文，仅回环。设备由 Chromium 提供，测试麦克风全为静音。
const build=createRequire(import.meta.resolve('vite'))('esbuild').build
const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/connect/index.ts',import.meta.url))],
  bundle:true,platform:'browser',format:'esm',write:false,target:'es2022',define:{'process.env.TARO_ENV':'"h5"'}})
const pageHTML=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>本机通话验收样例</title>
<meta name="viewport" content="width=device-width,initial-scale=1"><main><h1>当面通话</h1><output id="status">等待配对</output>
<video id="remote" muted autoplay playsinline></video><button id="accept">同意这次通话</button>
<button id="start">开启所选媒体</button><button id="stop">结束通话或共享</button></main>
<script type="importmap">{"imports":{"sindremobile/connect":"/connect.mjs"}}</script></html>`
const server=createServer((req,res)=>{
  if(req.url==='/')res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end(pageHTML)
  else if(req.url==='/connect.mjs')res.writeHead(200,{'content-type':'text/javascript'}).end(bundle.outputFiles[0].contents)
  else res.writeHead(404).end()
})
server.listen(0,'127.0.0.1');await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port
const scratch=await mkdtemp(join(tmpdir(),'sindre-test-peer-')),silence=join(scratch,'silence.wav')
const wav=Buffer.alloc(44+48000*2);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8)
wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(48000,24)
wav.writeUInt32LE(96000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
await writeFile(silence,wav)
let browser
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,args:[
    '--allow-loopback-in-peer-connection','--use-fake-device-for-media-stream=display-media-type=browser',
    '--use-fake-ui-for-media-stream','--auto-accept-this-tab-capture','--use-file-for-fake-audio-capture='+silence]})
  const pages=[],errors=[],external=[]
  for(let i=0;i<2;i++){
    const c=await browser.newContext()
    const p=await c.newPage();pages.push(p);p.on('pageerror',e=>errors.push(e.message))
    p.on('request',r=>{if(new URL(r.url()).origin!==origin)external.push(r.url())});await p.goto(origin)
    await p.evaluate(async()=>{
      window.nearby=(await import('sindremobile/connect')).nearby
      window.count={user:0,display:0};window.captured=[]
      for(const [key,type] of [['getUserMedia','user'],['getDisplayMedia','display']]){
        const d=navigator.mediaDevices,f=d[key].bind(d)
        Object.defineProperty(d,key,{value:async opt=>{
          window.count[type]++;const stream=await f(opt);window.captured.push(...stream.getTracks())
          if(window.holdCapture)await new Promise(resolve=>{window.deliverCapture=resolve})
          return stream
        }})
      }
      // 只读标准 getStats 检查解码/收包，不替代 ICE 或 RTP。
      const real=RTCPeerConnection
      window.RTCPeerConnection=class extends real{constructor(config){if(config.iceServers.length)throw Error('external ICE');super(config);window.pc=this}}
    })
  }
  const [a,b]=pages
  const count=p=>p.evaluate(()=>({...window.count}))
  async function one(p,mode,invite,accept){
    await p.evaluate(({mode,invite,accept})=>{
      window.state={};window.captureResult=undefined;const s=window.state,n=window.nearby
      window.pending=n.call({mode,invite:invite??undefined,timeoutMs:10000,
        exchange(value,role){s.out=value;return role==='invite'?new Promise(r=>{s.reply=r}):undefined},
        confirm(d){s.review=d;return new Promise(r=>{document.querySelector('#accept').onclick=()=>r(accept)})}
      }).then(r=>{
        s.result=r.ok?'paired':r.reason
        if(r.ok){
          window.session=r.value;document.querySelector('#remote').srcObject=r.value.remoteStream
          document.querySelector('#status').textContent='已配对，尚未启动设备'
          document.querySelector('#start').onclick=()=>{void r.value.start().then(v=>{
            window.captureResult=v.ok?'ok':v.reason;document.querySelector('#status').textContent=r.value.state})}
          document.querySelector('#stop').onclick=()=>r.value.stop()
          void r.value.ended.then(()=>{document.querySelector('#status').textContent='已结束'})
        }
        return s.result
      })
    },{mode,invite,accept})
  }
  async function pair(mode,accept=true){
    await one(a,mode,null,true);await a.waitForFunction(()=>state.out||state.result)
    const offer=await a.evaluate(()=>state.out);assert.ok(offer,'offer: '+await a.evaluate(()=>state.result));assert.ok(offer.startsWith('sindre-call/1 '+mode+' '))
    const rejects=await b.evaluate(async({mode,offer})=>{
      const args={invite:offer,confirm:()=>true,exchange:()=>{throw Error('must not pair')}}
      return [(await nearby.chat(args)).reason,(await nearby.call({...args,mode:mode==='video'?'audio':'video'})).reason]
    },{mode,offer})
    assert.deepEqual(rejects,['execution_failed','execution_failed'])
    await one(b,mode,offer,accept);await b.waitForFunction(()=>state.out||state.result)
    const answer=await b.evaluate(()=>state.out);assert.ok(answer,'answer: '+await b.evaluate(()=>state.result))
    await a.evaluate(value=>state.reply(value),answer)
    await Promise.all(pages.map(p=>p.waitForFunction(()=>state.review||state.result)))
    const reviews=await Promise.all(pages.map(p=>p.evaluate(()=>state.review)))
    assert.equal(reviews[0]?.code,reviews[1]?.code);assert.match(reviews[0]?.code,/^[A-F\d]{4}( [A-F\d]{4}){3}$/)
    assert.deepEqual(reviews.map(v=>v.role),['caller','guest']);assert.deepEqual(reviews.map(v=>v.mode),[mode,mode])
    await a.click('#accept');assert.notEqual(await a.evaluate(()=>state.result),'paired');await b.click('#accept')
    return Promise.all(pages.map(p=>p.evaluate(()=>pending)))
  }
  async function start(p){await p.bringToFront();await p.click('#start');await p.waitForFunction(()=>captureResult!==undefined);return p.evaluate(()=>captureResult)}
  async function received(p,kinds){
    // 在 Node 侧等待每一份真实异步 getStats 报告。断言与日志复用同一份快照，
    // 不把 Promise 的 truthy 值或随后另一次尚无数据的报告误当作媒体证据。
    const deadline=Date.now()+15000
    const complete=rows=>kinds.every(k=>rows.some(r=>r.kind===k&&r.packets>0&&(k!=='video'||r.frames>0)))
    let snapshot
    do{
      snapshot=await p.evaluate(async()=>{
        const stats=await pc.getStats()
        return {connection:pc.connectionState,ice:pc.iceConnectionState,
          senders:pc.getSenders().map(s=>({kind:s.track?.kind??null,state:s.track?.readyState??null})),
          tracks:pc.getReceivers().map(r=>({kind:r.track.kind,state:r.track.readyState,muted:r.track.muted})),
          inbound:[...stats.values()].filter(r=>r.type==='inbound-rtp').map(r=>({kind:r.kind,packets:r.packetsReceived??0,frames:r.framesDecoded??0})),
          outbound:[...stats.values()].filter(r=>r.type==='outbound-rtp').map(r=>({kind:r.kind,packets:r.packetsSent??0,frames:r.framesEncoded??0}))}
      })
      if(complete(snapshot.inbound))break
      await sleep(150)
    }while(Date.now()<deadline)
    for(const kind of kinds)assert.ok(snapshot.inbound.some(r=>r.kind===kind&&r.packets>0&&(kind!=='video'||r.frames>0)),
      '缺少真实入站 '+kind+' RTP/解码证据：'+JSON.stringify(snapshot))
    return snapshot.inbound
  }
  async function stopped(p){await p.waitForFunction(()=>session.state==='closed');assert.equal(await p.evaluate(()=>captured.every(t=>t.readyState==='ended')),true)}
  const declined=await pair('video',false);assert.equal(declined[1],'permission_denied');assert.notEqual(declined[0],'paired')
  for(const p of pages)assert.deepEqual(await count(p),{user:0,display:0})
  for(const mode of ['audio','video','screen']){
    const before=await Promise.all(pages.map(count));assert.deepEqual(await pair(mode),['paired','paired'])
    assert.deepEqual(await Promise.all(pages.map(count)),before)
    assert.equal(await start(a),'ok');assert.equal(await start(b),'ok')
    const kinds=mode==='video'?['audio','video']:[mode==='audio'?'audio':'video']
    const inbound=await received(b,kinds)
    const reverse=mode!=='screen'?await received(a,kinds):null
    if(mode==='screen'){
      assert.deepEqual(await count(b),before[1]);assert.equal((await count(a)).display,before[0].display+1);assert.equal((await count(a)).user,before[0].user)
      assert.ok(await b.evaluate(()=>pc.getSenders().every(s=>s.track===null)))
    }
    console.log(mode+'：双方配对前零采集；实际 RTP / 解码统计 '+JSON.stringify({guest:inbound,caller:reverse}))
    await b.click('#stop');await Promise.all(pages.map(stopped))
  }
  // 用户在操作系统授权框尚未返回时结束，迟到的轨道必须释放；不得重新激活通话。
  assert.deepEqual(await pair('audio'),['paired','paired'])
  await a.evaluate(()=>{window.holdCapture=true});await a.bringToFront();await a.click('#start');await a.waitForFunction(()=>window.deliverCapture)
  await a.click('#stop');await a.waitForFunction(()=>captureResult==='cancelled')
  await a.evaluate(()=>window.deliverCapture());await Promise.all(pages.map(stopped))
  assert.deepEqual(errors,[]);assert.deepEqual(external,[])
  console.log('拒绝、邀请用途不匹配、结束后双端释放、授权迟到清理均通过。两个 Chromium 上下文与合成设备；无真机、无公网服务。')
}finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(scratch,{recursive:true,force:true})}
