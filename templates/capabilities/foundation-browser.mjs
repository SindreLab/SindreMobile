/** 在真正渲染的工具应用中核对路由、状态和语言。只使用回环 HTTPS，不连接第三方。 */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {openDesk} from '../orders/service.mjs'
const [project,out]=process.argv.slice(2)
if(!out)throw Error('node templates/capabilities/foundation-browser.mjs <生成的 tools 工程> <截图目录>')
const {chromium}=createRequire(new URL('../../qa/package.json',import.meta.url))('playwright-core')
const temp=mkdtempSync(join(tmpdir(),'sm-state-ui-')),key=join(temp,'key'),cert=join(temp,'cert')
let b,s
try{
 mkdirSync(out,{recursive:true})
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'})
 s=await openDesk({dist:resolve(project,'dist/h5'),key:readFileSync(key),cert:readFileSync(cert),accountCodes:new Map([[randomBytes(28).toString('hex'),'atelier']])})
 b=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined})
 const c=await b.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true,colorScheme:'light',locale:'zh-CN',reducedMotion:'reduce',ignoreHTTPSErrors:true})
 const errors=[],other=[]
 await c.route('**/*',r=>{const u=new URL(r.request().url());if(s.origin===u.origin||['data:','blob:'].includes(u.protocol))return r.continue();other.push(u.origin);return r.abort()})
 const p=await c.newPage();p.on('pageerror',e=>errors.push(e.name));p.setDefaultTimeout(12000)
 const button=n=>p.getByRole('button',{name:n,exact:true}).click()
 const see=t=>p.getByText(t,{exact:true}).first().waitFor()
 async function shot(file){await p.evaluate(()=>document.fonts.ready);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.screenshot({path:join(out,file),animations:'disabled'})}
 await p.goto(s.origin);await see('长度换算');await p.getByLabel('长度（毫米）').fill('50.8');await see('2 in')
 await button('记入本次记录');await see('已加入本次计算记录。');await button('查看计算记录');await see('本次计算记录');await see('50.8 mm → 2 in');await shot('05-session-history-light-390.png')
 await button('返回换算');await see('2 in');await button('中文 / EN');await see('Length conversion')
 await see('Calculated on this device.');await see('Added to this session.');await button('View history');await see('This session');await see('50.8 mm → 2 in');await button('Back to converter')
 await see('Length conversion');await shot('06-runtime-tools-light-390.png');assert.deepEqual(errors,[]);assert.deepEqual(other,[])
 const result={browser:b.version(),registeredScreens:2,historyRoundTrip:true,savedInMemory:'50.8 mm → 2 in',locale:'zh-CN → en',externalOrigins:0,pageErrors:0,physicalDevices:false}
 writeFileSync(join(out,'foundation-result.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result))
}finally{await b?.close();await s?.close();rmSync(temp,{recursive:true,force:true})}
