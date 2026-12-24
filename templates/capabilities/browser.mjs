/** 合批浏览器冒烟：只与回环 HTTPS 及同机另一个 Chromium 会话通信；没有生产账户、真实付款或真实模型。 */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {openDesk} from '../orders/service.mjs'
const [prefix,outDir]=process.argv.slice(2)
if(!outDir)throw Error('node templates/capabilities/browser.mjs <包含 chat/assistant/tools/map 工程名前缀> <证据目录>')
const {chromium}=createRequire(new URL('../../qa/package.json',import.meta.url))('playwright-core')
const tmp=mkdtempSync(join(tmpdir(),'sm-spoke-browser-')),key=join(tmp,'key'),cert=join(tmp,'cert'),code=randomBytes(24).toString('hex')
mkdirSync(outDir,{recursive:true})
let browser;const servers=[],contexts=[],errors=[],external=[],checks={}
try{
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'})
 browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,args:['--allow-loopback-in-peer-connection']})
 async function start(mode,generate){const host=await openDesk({dist:resolve(prefix+mode,'dist/h5'),key:readFileSync(key),cert:readFileSync(cert),accountCodes:new Map([[code,'atelier']]),generate});servers.push(host);return host}
 async function tab(host,dark=false){const ctx=await browser.newContext({viewport:{width:dark?360:390,height:dark?800:844},deviceScaleFactor:1,isMobile:true,hasTouch:true,colorScheme:dark?'dark':'light',locale:'zh-CN',ignoreHTTPSErrors:true,reducedMotion:'reduce'})
  contexts.push(ctx);await ctx.route('**/*',r=>{const url=new URL(r.request().url());if(url.origin===host.origin||['blob:','data:'].includes(url.protocol))return r.continue();external.push(url.origin);return r.abort()})
  const p=await ctx.newPage();p.setDefaultTimeout(14000);p.on('pageerror',e=>errors.push(e.message));await p.goto(host.origin)
  const click=(t)=>p.getByRole('button',{name:t,exact:true}).click(),see=(t)=>p.getByText(t,{exact:true}).first().waitFor()
  const shot=async name=>{const width=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);assert.ok(width[0]<=width[1]);await p.screenshot({path:join(outDir,name),animations:'disabled'})}
  return {ctx,p,click,see,shot}}
 const tools=await tab(await start('tools'));await tools.see('1 in');await tools.p.getByLabel('长度（毫米）').fill('50.8');await tools.see('2 in');await tools.shot('01-tools-light-390.png');checks.tools='50.8 mm → 2 in'
 const map=await tab(await start('map'),true);await map.p.getByLabel('要在地图中搜索的关键词').fill('公园');assert.equal(await map.p.getByRole('button',{name:'在高德搜索',exact:true}).isEnabled(),true);await map.shot('02-map-dark-360.png');checks.map='只在本机输入关键词；没有调用外部高德。'
 const ai=await tab(await start('assistant'));await ai.p.getByLabel('工作室访问码').fill(code);await ai.click('登录');await ai.p.getByLabel('问题').fill('synthetic check');await ai.click('发送给工作区模型');await ai.see('本机工作区未启用模型。请联系服务维护者；未生成答复。');await ai.shot('03-assistant-unconfigured-light-390.png');checks.ai='真实 HTTPS 503；没有假答复，没有真实权重推理。'
 const ch=await start('chat'),a=await tab(ch),b=await tab(ch,true);const field='本次信令（仅与选定同伴交换）'
 await a.click('生成本次邀请')
 try{await a.p.getByLabel(field).waitFor()}catch(e){
  const hint=await a.p.getByRole('status').last().innerText(),host=await a.p.evaluate(()=>({secure:isSecureContext,rtc:typeof RTCPeerConnection,crypto:!!globalThis.crypto?.subtle}))
  checks.chat={connected:false,visibleReason:hint,host};checks.file={delivered:false};await a.shot('04-peer-unavailable-light-390.png')
  writeFileSync(join(outDir,'result.json'),JSON.stringify({browser:browser.version(),checks,pageErrors:errors.length,externalOrigins:external.length,physicalDevices:false,actualLLM:false},null,2)+'\n')
  console.log('受控 H5 未建立会话：'+JSON.stringify(checks.chat));throw e
 }
 const offer=await a.p.getByLabel(field).inputValue()
 await b.p.getByLabel('对端邀请').fill(offer);await b.click('使用这个邀请');await b.p.getByLabel(field).waitFor()
 const answer=await b.p.getByLabel(field).inputValue();await b.click('我已交给对端');await a.p.getByLabel('对端答复').fill(answer);await a.click('提交对端答复')
 const ca=await a.p.getByText('请与对端当面核对：',{exact:false}).first().innerText(),cb=await b.p.getByText('请与对端当面核对：',{exact:false}).first().innerText();assert.equal(ca,cb)
 await Promise.all([a.click('确认本次操作'),b.click('确认本次操作')])
 await Promise.all([a.see('双方已核对并同意，直连会话就绪。'),b.see('双方已核对并同意，直连会话就绪。')])
 await a.p.getByLabel('消息').fill('受控文字 01');await a.click('发送文字');await b.see('对方：受控文字 01');await a.see('对端应用已确认收到文字，不等于已读。');await b.shot('04-peer-chat-dark-360.png')
 await a.click('切换文件');const payload=Buffer.from(Array.from({length:513},(_,i)=>i%251))
 const choose=a.p.waitForEvent('filechooser');await a.click('选择文件');await (await choose).setFiles({name:'synthetic.bin',mimeType:'application/octet-stream',buffer:payload})
 await a.click('确认本次操作');await b.click('确认本次操作');await b.see('已收至本页内存，尚未另存。');await a.see('对端应用确认收到文件，不代表已经保存到磁盘。')
 const dl=b.p.waitForEvent('download');await b.click('另存到本机');const downloaded=await dl;assert.equal(downloaded.suggestedFilename(),'synthetic.bin');await downloaded.saveAs(join(tmp,'received.bin'));assert.deepEqual(readFileSync(join(tmp,'received.bin')),payload)
 await b.shot('05-file-received-dark-360.png');checks.chat='双浏览器当面信令与显式核对；消息到达对端应用。';checks.file={bytes:payload.length,saveMatches:true};assert.deepEqual(errors,[]);assert.deepEqual(external,[])
 writeFileSync(join(outDir,'result.json'),JSON.stringify({browser:browser.version(),checks,pageErrors:errors.length,externalOrigins:external.length,physicalDevices:false,actualLLM:false},null,2)+'\n');console.log(JSON.stringify(checks))
}finally{for(const ctx of contexts)await ctx.close();await browser?.close();for(const server of servers)await server.close();rmSync(tmp,{recursive:true,force:true})}
