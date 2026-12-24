/** 集中检查生成出来的真实页面与本机 TLS 服务；浏览器不拦截或伪造接口响应。 */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {openDesk} from './service.mjs'
const [project,output]=process.argv.slice(2)
if(!output)throw Error('node templates/orders/browser.mjs <已生成和构建的目录> <截图目录>')
const {chromium}=createRequire(new URL('../../qa/package.json',import.meta.url))('playwright-core')
const temp=mkdtempSync(join(tmpdir(),'sm-orders-ui-')),writer=randomBytes(24).toString('hex')
const cert=join(temp,'cert'),key=join(temp,'key')
let server,browser
try{
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'})
  server=await openDesk({dist:resolve(project,'dist/h5'),key:readFileSync(key),cert:readFileSync(cert),accountCodes:new Map([[writer,'atelier']])})
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']})
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true,
    colorScheme:'light',locale:'zh-CN',ignoreHTTPSErrors:true,reducedMotion:'reduce'})
  const page=await context.newPage(),errors=[],foreign=[]
  page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message))
  await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===server.origin||['blob:','data:'].includes(u.protocol))return route.continue()
    foreign.push(u.origin);return route.abort()})
  const button=n=>page.getByRole('button',{name:n,exact:true}),has=n=>page.getByText(n,{exact:true}).first().waitFor()
  const dir=resolve(output);mkdirSync(dir,{recursive:true})
  const shot=async(name)=>{await page.evaluate(()=>document.fonts.ready);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.screenshot({path:join(dir,name+'.png'),animations:'disabled'})}
  await page.goto(server.origin);await has('工作室登录');assert.ok((await page.locator('.od-password').boundingBox()).height>=44);await shot('01-login-light-390')
  const input=page.getByLabel('工作室访问码',{exact:true})
  await input.fill('invalid-test-code');await button('登录工作台').click();await has('访问码无效或会话已过期，请重新登录。')
  await input.fill(writer);await button('登录工作台').click();await button('打开 FW-021').waitFor()
  assert.equal(await page.locator('input[type=password]').count(),0);await shot('02-orders-light-390')
  await button('查看会员权益').click();await has('会员中心');await has('协作席位');await has('可交付模型')
  assert.equal(server.audit.memberships,1);await shot('04-membership-light-390');await button('返回订单').click()
  await button('打开 FW-021').click();await has('尚无交付文件')
  const bytes=Buffer.alloc(84+4*50);bytes.writeUInt32LE(4,80)
  const p=[[0,0,0],[25,0,0],[5,18,0],[8,6,14]]
  ;[[0,2,1],[0,1,3],[1,2,3],[2,0,3]].forEach((ids,f)=>ids.forEach((id,i)=>p[id].forEach((v,j)=>bytes.writeFloatLE(v,84+f*50+12+i*12+j*4))))
  const chooser=page.waitForEvent('filechooser');await button('选择 STL').click()
  await (await chooser).setFiles({name:'folded-piece.stl',mimeType:'application/octet-stream',buffer:bytes})
  await has('已选择文件，尚未上传。');assert.equal(server.audit.uploads,0)
  await button('确认上传').click();await has('附件已上传。可从服务端重新读取并查看。')
  assert.equal(server.audit.uploads,1);assert.equal(server.audit.models,0)
  await button('查看服务端模型').click();await page.getByText('4 个三角面',{exact:false}).first().waitFor()
  assert.equal(server.audit.models,1);await page.emulateMedia({colorScheme:'dark'});await page.setViewportSize({width:360,height:800})
  await page.locator('.sm-model-view').scrollIntoViewIfNeeded();await shot('03-model-dark-360');await button('复位视角').click()
  const storage=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage,document.cookie]))
  assert.ok(!storage.includes(writer));assert.ok(!/[a-f0-9]{64}/.test(storage))
  await button('退出').click();await has('已退出工作台。');await has('工作室登录')
  assert.deepEqual(errors,[]);assert.deepEqual(foreign,[])
  writeFileSync(join(dir,'result.json'),JSON.stringify({host:'Chromium H5 mobile viewport, loopback HTTPS',browser:browser.version(),orders:2,
    memberships:server.audit.memberships,uploads:server.audit.uploads,models:server.audit.models,geometry:{triangles:4,byteLength:bytes.length},externalOrigins:0,runtimeErrors:0,
    nativeDevice:false,miniProgramDevice:false,productionLogin:false,payment:false},null,2)+'\n')
  console.log('H5_ORDER_DESK_PASS',JSON.stringify(server.audit))
}finally{await browser?.close();await server?.close();rmSync(temp,{recursive:true,force:true})}
