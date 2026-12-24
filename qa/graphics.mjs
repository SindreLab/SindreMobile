import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, copyFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname,join,resolve,sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { benchmarkSTL } from './graphics-benchmark.mjs'
import { checkImageAnnotator } from './image-annotator.mjs'
import { checkSurfaceMeasure } from './model-measure.mjs'
import { makePart } from '../examples/graphics-preview/part.ts'

const benchmarkIdx=process.argv.indexOf('--benchmark-stl')
const benchmarkFile=benchmarkIdx<0?null:process.argv[benchmarkIdx+1]
if(benchmarkIdx>=0 && (!benchmarkFile||!statSync(benchmarkFile).isFile()))throw Error('请提供一个可读取的本地 STL 文件')
const root=fileURLToPath(new URL('../',import.meta.url)), sample=makePart()
const evidence=join(root,'dist','graphics-evidence');mkdirSync(evidence,{recursive:true})
// 单独生成消费应用，不覆盖默认 50 行示例、用户的产物或其他分支。
const workspace=mkdtempSync(join(tmpdir(),'sindremobile-graphics-')), app=join(workspace,'app')
function run(bin,args,cwd) {
  const p=spawnSync(bin,args,{cwd,stdio:'inherit',env:process.env})
  if(p.error||p.status!==0)throw p.error||Error('构建命令退出 '+p.status)
}
run(process.execPath,[join(root,'cli/index.mjs'),'create',app],root)
symlinkSync(join(root,'node_modules'),join(app,'node_modules'),process.platform==='win32'?'junction':'dir')
const entry=join(app,'examples/field-notes/pages/index')
for(const f of ['index.tsx','part.ts','reference.ts'])copyFileSync(join(root,'examples/graphics-preview',f),join(entry,f))
if(benchmarkFile){
  // 基准宿主按明确选择的输入设置公开的字节上限；不放宽 SDK 默认 16 MiB。
  const path=join(entry,'index.tsx')
  const max=statSync(benchmarkFile).size
  if(!Number.isSafeInteger(max)||max<1)throw Error('模型为空或太大')
  writeFileSync(path,readFileSync(path,'utf8').replace('<ThreeViewer src=', '<ThreeViewer maxBytes={'+max+'} src='))
}
for(const target of ['weapp','h5'])run(process.execPath,[join(app,'cli/index.mjs'),'build',target],app)
const h5=join(app,'dist/h5'),weapp=join(app,'dist/weapp')
writeFileSync(join(h5,'part.stl'),Buffer.from(sample.bytes))
writeFileSync(join(weapp,'part.stl'),Buffer.from(sample.bytes))
copyFileSync(join(root,'examples/graphics-preview/part-reference.svg'),join(h5,'part-reference.svg'))
copyFileSync(join(root,'examples/graphics-preview/part-reference.png'),join(weapp,'part-reference.png'))
assert.ok(statSync(join(weapp,'part-reference.png')).size>100)
const scripts=readdirSync(weapp,{recursive:true}).filter(s=>String(s).endsWith('.js'))
const code=scripts.map(s=>readFileSync(join(weapp,s),'utf8')).join('\n')
assert.doesNotMatch(code,/STLLoader|class WebGLRenderer|three\.module|THREE\.WebGLRenderer/)
assert.ok(code.includes('三维预览')||code.includes('\\u4e09'),'缺少小程序三维预览提示')
assert.ok(code.includes('drawArrays') && code.includes('getProgramParameter'),'缺少小程序 WebGL 绘制入口')
assert.ok(existsSync(join(weapp,'pages/index/index.wxml')))
if(process.env.SINDRE_GRAPHICS_BUILD_ONLY==='1') {console.log('产物:',h5,weapp);process.exit(0)}
let reqs=0,fail=false
const server=createServer((req,res)=>{
  try{
    const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname)
    if(path==='/part.stl'){reqs++;if(fail){res.writeHead(503).end();return}}
    const target=resolve(h5,'.'+(path==='/'?'/index.html':path))
    if(!target.startsWith(resolve(h5)+sep)||!statSync(target).isFile())throw Error()
    const type={'.js':'text/javascript','.css':'text/css','.html':'text/html; charset=utf-8','.stl':'application/octet-stream','.svg':'image/svg+xml'}[extname(target)]
    res.writeHead(200,{'Content-Type':type||'application/octet-stream','Cache-Control':'no-store'})
    createReadStream(target).pipe(res)
  }catch{res.writeHead(404).end()}
})
server.listen(0,'127.0.0.1');await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port
if(process.argv.includes('--serve')){
  console.log('交互样例（仅本机）：'+origin+' ，Ctrl+C 退出。')
  await once(server,'close'); process.exit(0)
}
let browser
try{
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,
    args:process.env.SINDRE_GRAPHICS_SOFTWARE==='1'?['--use-angle=swiftshader','--enable-unsafe-swiftshader']:[]})
  if(benchmarkFile){
    const report=await benchmarkSTL(browser,origin,benchmarkFile)
    writeFileSync(join(evidence,'benchmark.json'),JSON.stringify(report,null,2)+'\n')
    console.log(JSON.stringify(report))
  }else{
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2,hasTouch:true,colorScheme:'light'})
  const errors=[],external=[],resources=[]
  page.on('request',req=>resources.push(req.url()))
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>{
    if(!route.request().url().startsWith(origin+'/')){external.push(new URL(route.request().url()).origin);return route.abort()}
    return route.continue()
  })
  await page.goto(origin);await page.getByRole('img',{name:'偏心衬套的外轮廓和通孔'}).waitFor()
  assert.equal(reqs,0,'二维页不读取三维文件')
  assert.ok(!resources.some(s=>s.includes('graphics-engine')||s.includes('render-stl')),'二维页不得请求三维引擎')
  assert.equal(await page.locator('svg[aria-label] path').count(),2)
  assert.ok(await page.locator('svg[aria-label] path').first().evaluate(p=>p.getTotalLength()>2))
  await page.screenshot({path:join(evidence,'outline-light-390.png')})
  const annotation=await checkImageAnnotator(page,evidence)
  assert.equal(reqs,0,'图像标注不读取 STL')
  assert.ok(!resources.some(s=>s.includes('graphics-engine')||s.includes('render-stl')),'开启图像标注不得加载 3D 引擎')
  const three=page.getByRole('button',{name:'查看三维'}),two=page.getByRole('button',{name:'查看二维'})
  fail=true; await three.click(); const retry=page.getByRole('button',{name:'重试'});await retry.waitFor()
  assert.equal(reqs,1);assert.equal(await page.locator('.sm-model-stage canvas').count(),0)
  fail=false;await retry.click();await page.getByRole('status').filter({hasText:sample.faces+' 个三角面'}).waitFor()
  assert.equal(reqs,2)
  assert.ok(resources.some(s=>s.includes('graphics-engine')),'3D 峰值依赖应独立按需加载')
  const canvas=page.getByRole('img',{name:'偏心衬套模型'})
  const bounds=await canvas.evaluate(c=>({cssWidth:c.clientWidth,cssHeight:c.clientHeight,width:c.width,height:c.height,viewport:innerWidth}))
  assert.ok(bounds.cssWidth>128 && bounds.cssWidth<=bounds.viewport && bounds.cssHeight>100 && bounds.width<=4096 && bounds.height<=4096,JSON.stringify(bounds))
  const gpu=await canvas.evaluate(c=>{const gl=c.getContext('webgl2'),d=gl?.getExtension('WEBGL_debug_renderer_info');return {
    version:gl?.getParameter(gl.VERSION),renderer:d?gl.getParameter(d.UNMASKED_RENDERER_WEBGL):null
  }})
  assert.ok(gpu.version?.includes('WebGL 2'))
  await page.screenshot({path:join(evidence,'model-light-390.png')})
  const snap=async()=>{await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));return (await canvas.screenshot({scale:'css'})).toString('base64')}
  await canvas.focus()
  const initial=await snap()
  async function delta(a,b){
    return page.evaluate(async([A,B])=>{
      async function pixels(src){
        const bytes=Uint8Array.from(atob(src),c=>c.charCodeAt(0))
        const img=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
        const c=document.createElement('canvas');c.width=img.width;c.height=img.height
        const ctx=c.getContext('2d');ctx.drawImage(img,0,0);img.close()
        // 只比较绘图区，不把键盘出现/鼠标隐藏的无障碍焦点框计为三维变化。
        const margin=8
        return ctx.getImageData(margin,margin,c.width-margin*2,c.height-margin*2).data
      }
      const x=await pixels(A),y=await pixels(B);let changed=0,foreground=0
      for(let i=0;i<x.length;i+=4){
        if(Math.abs(x[i]-y[i])+Math.abs(x[i+1]-y[i+1])+Math.abs(x[i+2]-y[i+2])>32)changed++
        if(Math.abs(x[i]-x[0])+Math.abs(x[i+1]-x[1])+Math.abs(x[i+2]-x[2])>55)foreground++
      }
      return {changed,foreground}
    },[a,b])
  }
  // 截图像素需真的改变，而不是只检测 canvas 节点存在或标签变色。
  await canvas.focus();await page.keyboard.press('ArrowRight');const rotated=await snap()
  const keyDelta=await delta(initial,rotated);assert.ok(keyDelta.changed>200 && keyDelta.foreground>1000,JSON.stringify(keyDelta))
  await page.keyboard.press('Home');const reset=await snap()
  const resetDelta=await delta(initial,reset)
  assert.ok(resetDelta.changed<80,JSON.stringify(resetDelta))
  const box=await canvas.boundingBox();const x=box.x+box.width/2,y=box.y+box.height/2
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+45,y+12,{steps:6});await page.mouse.up()
  const dragged=await delta(reset,await snap());assert.ok(dragged.changed>300,JSON.stringify(dragged))
  await page.keyboard.press('Home');const homeDelta=await delta(reset,await snap());assert.ok(homeDelta.changed<80,JSON.stringify(homeDelta))
  await page.mouse.move(x,y);await page.mouse.wheel(0,-120);const zoom=await delta(reset,await snap());assert.ok(zoom.changed>300,JSON.stringify(zoom))
  const touch=await page.context().newCDPSession(page)
  await page.getByRole('button',{name:'复位视角'}).click();const beforePinch=await snap()
  const tips=distance=>[{x:x-distance,y,id:1},{x:x+distance,y,id:2}]
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:tips(25)})
  for(const d of [32,39,47,55])await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:tips(d)})
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  const pinch=await delta(beforePinch,await snap());assert.ok(pinch.changed>300,JSON.stringify(pinch))
  await page.getByRole('button',{name:'复位视角'}).click();const tapReset=await delta(beforePinch,await snap())
  assert.ok(tapReset.changed<80,JSON.stringify(tapReset));await touch.detach()
  const surface=await checkSurfaceMeasure(page,canvas,evidence)
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await page.setViewportSize({width:320,height:740})
  await page.screenshot({path:join(evidence,'model-dark-320.png')});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await two.click();await page.getByRole('img',{name:'偏心衬套的外轮廓和通孔'}).waitFor()
  assert.equal(await page.locator('.sm-model-stage canvas').count(),0)
  // 重新挂载时切二维；即便旧 HTTP 随后恢复，也不能把模型重新插入二维页。
  let entered,release;const pending=new Promise(r=>entered=r),resume=new Promise(r=>release=r)
  await page.route('**/part.stl',async route=>{entered();await resume;try{await route.fulfill({body:Buffer.from(sample.bytes)})}catch{}})
  await three.click();let deadline
  try{await Promise.race([pending,new Promise((_,reject)=>{deadline=setTimeout(()=>reject(Error('示例重新打开原模型时没有读取 STL')),6000)})])}finally{clearTimeout(deadline)}
  await two.click();release()
  await page.getByRole('img',{name:'偏心衬套的外轮廓和通孔'}).waitFor()
  assert.equal(await page.locator('.sm-model-stage canvas').count(),0)
  // 确认显示能力不可用时不会让整个宿主页面失效。
  const noGL=await browser.newPage({viewport:{width:390,height:844}})
  await noGL.addInitScript(()=>{
    const base=HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext=function(kind,...args){
      return /webgl/.test(kind)?null:base.call(this,kind,...args)
    }
  })
  await noGL.goto(origin);await noGL.getByRole('button',{name:'查看三维'}).click()
  await noGL.getByRole('button',{name:'重试'}).waitFor()
  assert.equal(await noGL.locator('.sm-model-stage canvas').count(),0)
  await noGL.getByRole('button',{name:'查看二维'}).click()
  await noGL.getByRole('img',{name:'偏心衬套的外轮廓和通孔'}).waitFor();await noGL.close()
  assert.deepEqual(external,[]);assert.deepEqual(errors,[])
  const result={browser:browser.version(),annotation,surface,gpu,canvas:bounds,triangles:sample.faces,keyDelta,dragged,homeDelta,zoom,pinch,tapReset,resetDelta,
    network:'本地合成 STL；503 → 重试成功；换到二维后取消旧请求',withoutWebGL:'给出提示且可切回二维',mini:'仅编译，未做真机视觉验收',native:'原生图像标注单列编译；本次不是原生真机视觉验收'}
  console.log(JSON.stringify(result));writeFileSync(join(evidence,'result.json'),JSON.stringify(result,null,2)+'\n')
  console.log('截图与验收记录在 dist/graphics-evidence；独立示例产物:',h5)
  }
}finally{if(browser)await browser.close();server.close();server.closeAllConnections()}
