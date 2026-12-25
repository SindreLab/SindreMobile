// 生成实际业务应用，使用公开入口测试浏览器文件选择器及诚实的未接入路径。全程只用合成像素。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { cp, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname,join,resolve,sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {chromium} from 'playwright-core'
const repo=fileURLToPath(new URL('..',import.meta.url)), work=await mkdtemp(join(tmpdir(),'sm-camera-')), app=join(work,'app')
const run=(bin,args,cwd)=>execFileSync(bin,args,{cwd,stdio:'inherit'})
try {
  run(process.execPath,['cli/index.mjs','create',app],repo)
  await cp(join(repo,'examples/camera/index.tsx'),join(app,'examples/field-notes/pages/index/index.tsx'))
  run(process.env.BUN_EXECUTABLE||'bun',['install','--offline','--frozen-lockfile'],app)
  for(const target of ['weapp','h5']){
    run(process.execPath,['cli/index.mjs','build',target],app)
    const out=join(app,'dist',target)
    const js=(await Promise.all((await readdir(out,{recursive:true})).filter(f=>f.endsWith('.js')).map(f=>readFile(join(out,f),'utf8')))).join('')
    assert.ok(js.includes('camera.scanQRCode'));assert.ok(!js.includes('ExponentCamera')&&!js.includes('ExpoImagePicker'))
    if(target==='weapp'){
      const conf=JSON.parse(await readFile(join(out,'app.json'),'utf8'));assert.ok((await stat(join(out,conf.pages[0]+'.wxml'))).size)
      for(const name of ['scanCode','chooseMedia','qrCode','barCode','camera.mode.scanCode','camera.scanContinuous'])assert.ok(js.includes(name),name)
    }
  }
  const out=join(app,'dist/h5')
  const server=createServer(async(req,res)=>{try{
    const path=new URL(req.url,'http://localhost').pathname,f=resolve(out,'.'+(path==='/'?'/index.html':path))
    if(!f.startsWith(out+sep)||!(await stat(f)).isFile())throw Error()
    const type={'.html':'text/html;charset=utf-8','.js':'application/javascript','.css':'text/css'}[extname(f)]||'application/octet-stream'
    res.writeHead(200,{'Content-Type':type});createReadStream(f).pipe(res)
  }catch{res.writeHead(404).end()}})
  server.listen(0,'127.0.0.1');await once(server,'listening')
  let browser
  try{
    const origin='http://127.0.0.1:'+server.address().port
    browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined})
    const page=await browser.newPage({viewport:{width:390,height:844},colorScheme:'light'}),errors=[],requests=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',rt=>rt.request().url().startsWith(origin+'/')?rt.continue():rt.abort())
    // 即便误用浏览器硬件 API 也只会由本桩报错，绝不打开真实摄像头。
    await page.addInitScript(()=>{navigator.mediaDevices.getUserMedia=()=>{throw Error('DEVICE_MUST_NOT_OPEN')}})
    await page.goto(origin);await page.getByText('等待操作',{exact:true}).waitFor();page.on('request',r=>requests.push(r.method()))
    const choose=async(data)=>{
      const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:'选择图片'}).click()])
      assert.equal(await picker.element().getAttribute('accept'),'image/*');assert.equal(picker.isMultiple(),false);await picker.setFiles(data)
    }
    const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=','base64')
    await choose({name:'synthetic.png',mimeType:'image/png',buffer:pixel});await page.getByText('synthetic.png · '+pixel.length+' B',{exact:true}).waitFor()
    if(process.env.CAMERA_GALLERY_SCREENSHOT)await page.screenshot({path:process.env.CAMERA_GALLERY_SCREENSHOT})
    await choose({name:'not-a-photo.txt',mimeType:'text/plain',buffer:Buffer.from('test')});await page.getByText(/^execution_failed：/).waitFor()
    await choose([]);await page.getByText(/^cancelled：/).waitFor()
    for (const name of ['扫二维码','扫条码','连续扫码','拍照','录像']){await page.getByRole('button',{name,exact:true}).click();await page.getByText(/^unsupported：/).waitFor()}
    assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);assert.equal(await page.locator('input[type=file]').count(),0)
    console.log('CAMERA_H5',JSON.stringify({publicCalls:6,pngBytes:pixel.length,fileRejected:true,cancelled:true,hardwareOpened:0,actionRequests:0,physicalDevice:false}))
  } finally {try{await browser?.close()}finally{server.closeAllConnections();server.close()}}
} finally {await rm(work,{recursive:true,force:true})}

