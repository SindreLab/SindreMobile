import assert from 'node:assert/strict'
import { createReadStream, copyFileSync, existsSync, mkdirSync, mkdtempSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { dirname,extname,join,resolve,sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const work = mkdtempSync(join(tmpdir(), 'sindremobile-ui-'))
const project = join(work, 'consumer')
const output = resolve(root,'dist/ui-evidence')
mkdirSync(output,{recursive:true})
function run(args,cwd) {
  const result=spawnSync(process.execPath,args,{cwd,stdio:'inherit'})
  if(result.error||result.status!==0)throw Error(String(result.error??result.signal??result.status))
}
run([join(root,'cli/index.mjs'),'create',project],root)
copyFileSync(join(root,'examples/ui-showcase/index.tsx'),join(project,'examples/field-notes/pages/index/index.tsx'))
if(!existsSync(join(project,'node_modules')))symlinkSync(join(root,'node_modules'),join(project,'node_modules'),process.platform==='win32'?'junction':'dir')
for(const platform of ['h5','weapp'])run(['cli/index.mjs','build',platform],project)
console.log('隔离实际消费项目：'+project)
if(process.argv.includes('--build-only'))process.exit(0)
const dist=join(project,'dist/h5')
const server=createServer((req,res)=>{
  try {
    const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname)
    const file=resolve(dist,'.'+(path==='/'?'/index.html':path))
    if(!file.startsWith(resolve(dist)+sep)||!statSync(file).isFile())throw Error()
    const type={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'}[extname(file)]
    res.writeHead(200,{'Content-Type':type??'application/octet-stream'});createReadStream(file).pipe(res)
  }catch{res.writeHead(404).end()}
})
server.listen(0,'127.0.0.1');await once(server,'listening')
let browser
try {
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined})
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true,colorScheme:'light',reducedMotion:'no-preference'})
  const errors=[];page.on('pageerror',error=>errors.push(String(error)))
  await page.goto('http://127.0.0.1:'+server.address().port+'/')
  await page.getByText('现场记录',{exact:true}).waitFor()
  assert.ok(await page.locator('body').evaluate(e=>e.scrollWidth)<=390)
  await page.screenshot({path:join(output,'capture-light-390.png'),fullPage:true})
  const action=page.getByRole('button',{name:'预览本次记录'})
  await action.scrollIntoViewIfNeeded()
  const box=await action.boundingBox()
  assert.ok(box?.height>=43)
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
  await page.mouse.down()
  await page.waitForTimeout(140)
  const transform=await action.evaluate(e=>getComputedStyle(e).transform)
  assert.notEqual(transform,'none')
  await page.screenshot({path:join(output,'button-pressed.png')})
  await page.mouse.up()
  const dialog=page.getByRole('dialog',{name:'确认预览'})
  await dialog.waitFor()
  const modalBox=await dialog.boundingBox()
  assert.ok(modalBox&&modalBox.x>=16&&modalBox.y>=16&&Math.abs(modalBox.x+modalBox.width/2-195)<=2&&Math.abs(modalBox.y+modalBox.height/2-422)<=2,'弹窗必须居中且保留两侧安全间距')
  await page.screenshot({path:join(output,'dialog-light.png')})
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'})
  await action.click()
  await page.getByRole('button',{name:'完成预览'}).click()
  await page.getByText('预览完成',{exact:true}).waitFor()
  await page.getByRole('button',{name:'关闭提示'}).click()
  await page.getByRole('button',{name:'附件类型',exact:true}).click()
  await page.getByRole('button',{name:'现场照片',exact:true}).click()
  assert.match(await page.getByRole('button',{name:'附件类型',exact:true}).innerText(),/现场照片/)
  const field=page.getByRole('textbox',{name:'样件名称'});await field.fill('')
  await action.click();await page.getByText('请输入有效名称').waitFor()
  await field.fill('测试记录');assert.equal(await page.getByText('请输入有效名称').count(),0)
  const toggle=page.getByRole('switch')
  assert.equal(await toggle.getAttribute('aria-checked'),'true');await toggle.click();assert.equal(await toggle.getAttribute('aria-checked'),'false')
  await page.getByRole('button',{name:'外观与交互'}).click()
  await page.getByRole('button',{name:'工作台'}).click()
  await page.getByRole('button',{name:'深色'}).click()
  await page.getByRole('button',{name:'紧凑'}).click()
  await page.getByRole('slider').fill('35');await page.getByText('35',{exact:true}).waitFor()
  assert.equal(await page.locator('.sm-ui-scope').evaluate(e=>getComputedStyle(e).getPropertyValue('--sm-paper').trim()),'#121d24')
  await page.setViewportSize({width:320,height:740})
  assert.ok(await page.locator('body').evaluate(e=>e.scrollWidth)<=320)
  await page.screenshot({path:join(output,'appearance-dark-320.png'),fullPage:true})
  const surface=page.locator('.sm-ui-gesture')
  await surface.scrollIntoViewIfNeeded()
  const rect=await surface.boundingBox()
  await page.mouse.move(rect.x+40,rect.y+30);await page.mouse.down()
  await page.mouse.move(rect.x+70,rect.y+40,{steps:5});await page.mouse.up()
  assert.match(await surface.innerText(),/30 px/)
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.locator('.sm-ui-scope.sm-ui-no-motion').waitFor()
  assert.deepEqual(errors,[])
  writeFileSync(join(output,'result.json'),JSON.stringify({project,transform,buttonHeight:box.height,deviceVerified:false,viewports:[[390,844],[320,740]],cases:'layout, press, centered dialog escape, toast, select, validation, switch, theme, slider, gestures, reduced motion'},null,2))
  console.log('截图和实际交互结果：'+output)
} finally {await browser?.close();server.close()}
