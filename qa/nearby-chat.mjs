import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {chromium} from 'playwright-core'

// 两个独立浏览器上下文；仅人工信令交换由测试控制器代劳。库仍走公开入口及浏览器自己的 ICE/DTLS/SCTP。
// 复用锁定的 Vite 所带 esbuild，真实构建 SDK 浏览器依赖闭包，不手工维护易漏的 TS 路由白名单。
const {build}=createRequire(import.meta.resolve('vite'))('esbuild')
const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/connect/index.ts',import.meta.url))],
  bundle:true,platform:'browser',format:'esm',target:'es2022',write:false,metafile:true,
  define:{'process.env.TARO_ENV':'"h5"'}})
assert.equal(bundle.outputFiles.length,1)
assert.ok(Object.values(bundle.metafile.outputs).every(out=>out.imports.length===0),'浏览器配对包不应有未解析或外部模块')
const source=bundle.outputFiles[0].contents
const html='<meta charset="utf-8"><script type="importmap">{"imports":{"sindremobile/connect":"/connect/index.mjs"}}</script>'
const s=createServer((req,res)=>{
  if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'}).end(html);return}
  if(req.url==='/connect/index.mjs'){res.writeHead(200,{'Content-Type':'text/javascript'}).end(source);return}
  res.writeHead(404).end()
})
s.listen(0,'127.0.0.1');await once(s,'listening')
let browser
try {
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--allow-loopback-in-peer-connection']})
  const origin='http://127.0.0.1:'+s.address().port, external=[], errors=[]
  const pages=[]
  for(let i=0;i<2;i++){const c=await browser.newContext();const p=await c.newPage()
    p.on('request',r=>{if(new URL(r.url()).origin!==origin)external.push(r.url())})
    p.on('pageerror',e=>errors.push(e.message))
    await p.goto(origin)
    await p.evaluate(async()=>{window.lib=(await import('sindremobile/connect')).nearby});pages.push(p)
  }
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
  assert.deepEqual(errors,[],'双端浏览器不应出现未处理脚本异常')
  assert.deepEqual(external,[],'浏览器互联不应请求外部服务')
}finally{await browser?.close();s.closeAllConnections();await new Promise(resolve=>s.close(resolve))}
