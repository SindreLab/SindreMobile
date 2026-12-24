// 定向开发自检，只处理合成色块，不打开本机相册、不访问外部网络。
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {chromium} from 'playwright-core'
const root=fileURLToPath(new URL('../',import.meta.url)),dir=await mkdtemp(join(tmpdir(),'sindre-image-tools-'))
const {build}=createRequire(import.meta.resolve('vite'))('esbuild')
await writeFile(join(dir,'entry.ts'),"export {imageTools} from "+JSON.stringify(join(root,'src/graphics/image-tools.ts'))+";export {qrcode} from "+JSON.stringify(join(root,'src/graphics/qrcode.ts')))
await build({entryPoints:[join(dir,'entry.ts')],outfile:join(dir,'entry.js'),bundle:true,format:'esm',platform:'browser',target:'es2022'})
const srv=createServer(async(req,res)=>req.url==='/entry.js'?res.writeHead(200,{'content-type':'text/javascript'}).end(await readFile(join(dir,'entry.js'))):res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><main>Local graphics check</main>'))
srv.listen(0,'127.0.0.1');await once(srv,'listening');let browser
try{
 browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,args:['--disable-dev-shm-usage']})
 const page=await browser.newPage(),origin='http://127.0.0.1:'+srv.address().port
 const ext=[];page.on('request',r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('blob:')&&!r.url().startsWith('data:'))ext.push(r.url())});await page.goto(origin)
 const result=await page.evaluate(async()=>{
  const {imageTools,qrcode}=await import('/entry.js'),c=document.createElement('canvas');c.width=256;c.height=128;const ctx=c.getContext('2d')
  ctx.fillStyle='#d5232d';ctx.fillRect(0,0,128,128);ctx.fillStyle='#2559ae';ctx.fillRect(128,0,128,128)
  const source=await new Promise(r=>c.toBlob(r,'image/png')),before=Array.from(new Uint8Array(await source.arrayBuffer()))
  const cropped=await imageTools.crop(source,[128,8,64,48]),compressed=await imageTools.compress(source,{quality:.72,maxSide:100}),annotated=await imageTools.annotate(source,[{kind:'point',at:[32,32]}],{color:[0,255,0],radius:4})
  const sample=async output=>{if(!output.ok)throw Error(output.message);const b=await createImageBitmap(output.value.blob);const t=document.createElement('canvas');t.width=b.width;t.height=b.height;const cx=t.getContext('2d');cx.drawImage(b,0,0);const p=Array.from(cx.getImageData(32,32,1,1).data);b.close();await output.value.release();return {w:t.width,h:t.height,p,format:output.value.blob.type,bytes:output.value.blob.size}}
  const qr=await qrcode.generate('二维码 · Sindre');if(!qr.ok)throw Error(qr.message)
  const node=new Image();node.src=qr.value.imageUri;await node.decode()
  return {crop:await sample(cropped),compress:await sample(compressed),annotate:await sample(annotated),sourceUnchanged:false,qrSize:[node.naturalWidth,node.naturalHeight,qr.value.width],raw:before,after:Array.from(new Uint8Array(await source.arrayBuffer()))}
 })
 const {raw,after,...data}=result;assert.deepEqual(raw,after);data.sourceUnchanged=true
 assert.deepEqual([data.crop.w,data.crop.h,data.crop.p],[64,48,[37,89,174,255]])
 assert.deepEqual([data.compress.w,data.compress.h,data.compress.format],[100,50,'image/jpeg'])
 assert.deepEqual(data.annotate.p,[0,255,0,255])
 assert.equal(data.qrSize[0],data.qrSize[2]);assert.equal(data.qrSize[1],data.qrSize[2]);assert.deepEqual(ext,[])
 console.log(JSON.stringify({browser:browser.version(),...data,externalRequests:0}))
}finally{await browser?.close();srv.closeAllConnections();await new Promise(done=>srv.close(done))}
