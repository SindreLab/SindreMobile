import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import {stripTypeScriptTypes} from 'node:module'
import {chromium} from 'playwright-core'

// 两个独立浏览器上下文；仅人工信令交换由测试控制器代劳。库仍走公开入口及浏览器自己的 ICE/DTLS/SCTP。
const approved=new Map([['/connect/native-https.ts','../src/connect/native-https.ts'],['/connect/receiver.ts','../src/connect/receiver.ts'],['/connect/sending.ts','../src/connect/sending.ts'],['/connect/contact.ts','../src/connect/contact.ts'],['/connect/resume.ts','../src/connect/resume.ts'],['/connect/room.ts','../src/connect/room.ts'],['/connect/signal-qr.ts','../src/connect/signal-qr.ts'],['/connect/native-discovery.ts','../src/connect/native-discovery.ts'],['/connect/index.ts','../src/connect/index.ts'],['/connect/chat.ts','../src/connect/chat.ts'],
  ['/connect/messaging.ts','../src/connect/messaging.ts'],['/connect/wechat-discovery.ts','../src/connect/wechat-discovery.ts'],
  ['/connect/transfer.ts','../src/connect/transfer.ts'],['/platform/capability.ts','../src/platform/capability.ts'],
  ['/platform/wechat.ts','../src/platform/wechat.ts']])
const modules=new Map(await Promise.all([...approved].map(async([url,src])=>[url,stripTypeScriptTypes(await readFile(new URL(src,import.meta.url),'utf8'),{mode:'strip'})])))
const html='<meta charset="utf-8"><script type="importmap">{"imports":{"sindremobile/connect":"/connect/index.ts"}}</script>'
const s=createServer((req,res)=>{
  if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'}).end(html);return}
  const data=modules.get(req.url)
  if(!data){res.writeHead(404).end();return}
  res.writeHead(200,{'Content-Type':'text/javascript'}).end(data)
})
s.listen(0,'127.0.0.1');await once(s,'listening')
let browser
try {
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--allow-loopback-in-peer-connection']})
  const pages=await Promise.all([0,1].map(async()=>{const c=await browser.newContext();const p=await c.newPage()
    await p.goto('http://127.0.0.1:'+s.address().port)
    await p.evaluate(async()=>{window.lib=(await import('sindremobile/connect')).nearby});return p}))
  const [a,b]=pages
  async function start(page,invite,accept=true){
    await page.evaluate(({invite,accept})=>{
      window.state={gotText:[],files:[],approved:[],allowFile:true,accept,signalOut:null,code:null}
      const state=window.state
      window.pending=window.lib.chat({
        invite:invite??undefined,timeoutMs:15000,
        exchange:async(value,role)=>{state.signalOut=value;if(role==='invite')return new Promise(resolve=>{state.take=resolve})},
        confirm:async({code})=>{state.code=code;return new Promise(resolve=>{state.approve=()=>resolve(state.accept)})},
        onText:text=>{state.gotText.push(text)},
        acceptFile:meta=>{state.approved.push(meta);return state.allowFile},
        onFile:async({name,bytes})=>{state.files.push({name,size:bytes.length,match:bytes.every((v,i)=>v===(i*13+7)%251)})},
      }).then(result=>{state.outcome=result.ok?'connected':result.reason;if(result.ok)window.peer=result.value;return state.outcome})
    },{invite,accept})
  }
  async function paired(acceptB=true){
    await start(a,null);await a.waitForFunction(()=>window.state.signalOut||window.state.outcome)
    const offer=await a.evaluate(()=>window.state.signalOut)
    assert.ok(offer,'host produced a local invitation: '+await a.evaluate(()=>window.state.outcome))
    await start(b,offer,acceptB);await b.waitForFunction(()=>window.state.signalOut||window.state.outcome)
    const reply=await b.evaluate(()=>window.state.signalOut)
    assert.ok(reply,'guest produced a local reply: '+await b.evaluate(()=>window.state.outcome))
    await a.evaluate(x=>window.state.take(x),reply)
    await Promise.all(pages.map(p=>p.waitForFunction(()=>window.state.code||window.state.outcome)))
    const codes=await Promise.all(pages.map(p=>p.evaluate(()=>window.state.code)))
    assert.match(codes[0],/^[\dA-F]{4}( [\dA-F]{4}){3}$/);assert.equal(codes[0],codes[1])
    await a.evaluate(()=>window.state.approve());assert.equal(await a.evaluate(()=>window.state.outcome),undefined)
    await b.evaluate(()=>window.state.approve())
    return Promise.all(pages.map(p=>p.evaluate(()=>window.pending)))
  }
  if(process.argv.includes('--expect-isolated')){
    await start(a,null);await a.waitForFunction(()=>window.state.outcome,{},{timeout:20000})
    assert.equal(await a.evaluate(()=>window.state.outcome),'unavailable')
    assert.equal(await a.evaluate(()=>window.state.signalOut),null)
    console.log('Chromium 隔离网络：无可用 ICE candidate，用户入口明确返回 unavailable，没有发布邀请或建立会话。非正向互通。')
  }else{
  assert.deepEqual(await paired(),['connected','connected'])
  assert.equal(await a.evaluate(async()=> (await window.peer.sendText('甲 → 乙：已收到')).ok),true)
  assert.equal(await b.evaluate(async()=> (await window.peer.sendText('乙 → 甲')).ok),true)
  assert.deepEqual(await a.evaluate(()=>window.state.gotText),['乙 → 甲']);assert.deepEqual(await b.evaluate(()=>window.state.gotText),['甲 → 乙：已收到'])
  const sendFile=(p,size,consent=true)=>p.evaluate(async({size,consent})=>{
    const bytes=Uint8Array.from({length:size},(_,i)=>(i*13+7)%251)
    return window.peer.sendFile({name:'示例.bin',bytes},{confirm:()=>consent})
  },{size,consent})
  assert.equal((await sendFile(a,98311)).ok,true)
  assert.deepEqual(await b.evaluate(()=>window.state.files),[{name:'示例.bin',size:98311,match:true}])
  const localDenied=await sendFile(a,13,false);assert.equal(localDenied.reason,'cancelled')
  assert.equal(await b.evaluate(()=>window.state.approved.length),1)
  await b.evaluate(()=>window.state.allowFile=false)
  assert.equal((await sendFile(a,81)).reason,'permission_denied')
  assert.equal(await b.evaluate(()=>window.state.files.length),1)
  assert.equal((await sendFile(b,65537)).ok,true)
  assert.deepEqual(await a.evaluate(()=>window.state.files),[{name:'示例.bin',size:65537,match:true}])
  await b.evaluate(()=>window.peer.close())
  assert.equal(await a.evaluate(async()=> (await window.peer.sendText('断开后不能重发')).ok),false)
  const rejected=await paired(false)
  assert.equal(rejected[1],'permission_denied');assert.notEqual(rejected[0],'connected')
  console.log('H5 Chromium：两个独立上下文真实数据通道；核对码双端相同，双向文字回执，98311 / 65537 字节双向逐字节相等，本端取消/对端拒收/关闭/拒绝配对通过。不是实体机局域网。')
  }
}finally{await browser?.close();s.closeAllConnections();await new Promise(resolve=>s.close(resolve))}
