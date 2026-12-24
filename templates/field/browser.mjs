/** 对生成的看板做真实浏览器冒烟记录。接口均由回环 HTTPS 服务响应；不访问外部账号、预约或支付。 */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {openDesk} from '../orders/service.mjs'
const [project,out]=process.argv.slice(2)
if(!out)throw Error('node templates/field/browser.mjs <H5 构建的 dashboard 模板目录> <截图目录>')
const { chromium }=createRequire(new URL('../../qa/package.json',import.meta.url))('playwright-core')
const temp=mkdtempSync(join(tmpdir(),'sindre-field-ui-')),code=randomBytes(24).toString('hex')
const cert=join(temp,'cert'),key=join(temp,'key')
let browser,server
try {
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'})
  server=await openDesk({dist:resolve(project,'dist/h5'),key:readFileSync(key),cert:readFileSync(cert),accountCodes:new Map([[code,'atelier']])})
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined})
  const dir=resolve(out);mkdirSync(dir,{recursive:true})
  const errors=[],external=[],changes=[]
  async function open(dark=false) {
    const ctx=await browser.newContext({viewport:{width:dark?360:390,height:dark?800:844},deviceScaleFactor:1,isMobile:true,hasTouch:true,
      colorScheme:dark?'dark':'light',locale:'zh-CN',ignoreHTTPSErrors:true,reducedMotion:'reduce'})
    await ctx.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===server.origin||['blob:','data:'].includes(u.protocol))return r.continue()
      external.push(u.origin);return r.abort()})
    const page=await ctx.newPage();page.setDefaultTimeout(12_000);page.on('pageerror',e=>errors.push(e.message))
    page.on('response',r=>{if(r.request().method()==='PUT')changes.push(r.status())})
    const click=n=>page.getByRole('button',{name:n,exact:true}).click()
    const see=n=>page.getByText(n,{exact:true}).first().waitFor()
    const login=async()=>{await page.getByLabel('工作室访问码').fill(code);await click('打开工作区');await page.getByRole('button',{name:'打开现场记录'}).waitFor()}
    const shot=async n=>{await page.evaluate(()=>document.fonts.ready);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      await page.screenshot({path:join(dir,n),animations:'disabled'})}
    await page.goto(server.origin);await login()
    return {ctx,page,click,see,login,shot}
  }
  const a=await open(),b=await open(true)
  await a.click('打开现场记录');await b.click('打开现场记录')
  await a.ctx.setOffline(true);await a.click('需复核');await a.see('已保存到本机，尚未上传。');assert.deepEqual(changes,[])
  await a.shot('01-offline-form-light-390.png');await a.ctx.setOffline(false)
  await a.page.reload();await a.login();await a.click('打开现场记录');await a.see('本机草稿 · 尚未同步')
  await b.click('正常');await b.click('确认同步草稿');await b.see('已核对服务端版本。')
  await a.click('确认同步草稿');await a.see('服务端：正常');await a.shot('02-conflict-light-390.png')
  await a.click('舍弃本机草稿，采用服务端');await a.see('已采用服务端当前版本。')
  await b.click('返回看板');await b.click('打开预约意向');await b.click('下午 14:00');await b.click('确认同步草稿');await b.see('已核对服务端版本。')
  await b.click('返回看板');await b.see('下午 14:00');await b.shot('03-dashboard-dark-360.png')
  await a.click('退出工作区');await a.page.getByLabel('工作室访问码').waitFor()
  assert.deepEqual(changes,[200,409,200]);assert.deepEqual(errors,[]);assert.deepEqual(external,[])
  const report={host:'Chromium H5 mobile viewport; same-origin loopback HTTPS; two isolated browser contexts',browser:browser.version(),
    offlineSave:true,offlineRequests:0,restoreAfterReloadAndLogin:true,fieldAndBookingWriteStatuses:changes,conflictPreserved:true,externalOrigins:0,runtimeErrors:0,
    physicalDevices:false,realBooking:false,payment:false}
  writeFileSync(join(dir,'result.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report))
} finally {await browser?.close();await server?.close();rmSync(temp,{recursive:true,force:true})}
