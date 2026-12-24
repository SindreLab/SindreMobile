// 使用真实桌面 WebGL 1 对照像素，不模拟微信 AppID、触控硬件、下载权限或真机性能。
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import ts from 'typescript'
import {chromium} from 'playwright-core'

const root=fileURLToPath(new URL('../',import.meta.url)), evidence=join(root,'dist','graphics-evidence','mini-gl')
const scripts=new Map(Object.entries({
  '/mini-model.ts':'src/graphics/mini-model.ts','/mini-render.ts':'src/graphics/mini-render.ts',
  '/portable-stl.ts':'src/graphics/portable-stl.ts','/mesh-edit.ts':'src/graphics/mesh-edit.ts','/part.ts':'examples/graphics-preview/part.ts'
}))
const server=createServer(async(req,res)=>{
  if(req.url==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end('<meta charset=utf-8><meta name=viewport content="width=device-width"><style>body{margin:0}canvas{display:block;width:100%;height:248px}</style><canvas id="model"></canvas>');return}
  const p=scripts.get(req.url)
  if(!p){res.writeHead(404).end();return}
  try{const src=await readFile(join(root,p),'utf8')
    const out=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText
    res.writeHead(200,{'content-type':'text/javascript; charset=utf-8'});res.end(out)
  }catch{res.writeHead(500).end()}
})
server.listen(0,'127.0.0.1');await once(server,'listening')
let browser
try{
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,headless:true,...(process.env.SINDRE_GRAPHICS_SOFTWARE==='1'?{args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']}: {})})
  const results=[]
  await mkdir(evidence,{recursive:true})
  for(const [width,theme] of [[390,'light'],[320,'dark']]){
    const page=await browser.newPage({viewport:{width,height:740},deviceScaleFactor:1})
    await page.goto('http://127.0.0.1:'+server.address().port)
    const result=await page.evaluate(async({width,theme})=>{
      const [{prepareMiniModel,pickMiniSurface,initialView},{miniRenderer},{makePart}]=await Promise.all([import('/mini-model.ts'),import('/mini-render.ts'),import('/part.ts')])
      const canvas=document.querySelector('canvas'),h=248;canvas.width=width;canvas.height=h
      const gl=canvas.getContext('webgl',{antialias:true,alpha:false,depth:true,preserveDrawingBuffer:true})
      if(!gl)throw Error('实测浏览器无 WebGL 1，不能记为通过')
      const model=prepareMiniModel(makePart().bytes), renderer=miniRenderer(gl,model),v=initialView(),dark=theme==='dark'
      const pixels=()=>{const p=new Uint8Array(width*h*4);gl.readPixels(0,0,width,h,gl.RGBA,gl.UNSIGNED_BYTE,p);return p}
      const compare=(a,b)=>{let n=0;for(let i=0;i<a.length;i+=4)if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2])n++;return n}
      renderer.draw(v,width,h,[],dark)
      const original=pixels(),base=original.subarray(0,4);let silhouette=0
      for(let i=0;i<original.length;i+=4)if(original[i]!==base[0]||original[i+1]!==base[1]||original[i+2]!==base[2])silhouette++
      renderer.draw({...v,yaw:v.yaw+.63,pitch:v.pitch-.26},width,h,[],dark);const rotation=compare(original,pixels())
      renderer.draw(v,width,h,[],dark);const reset=compare(original,pixels())
      const points=[]
      for(let x=Math.round(width*.25);x<width*.75;x+=8){
        const p=pickMiniSurface(model,v,width,h,x,Math.round(h/2))
        if(p&&(!points.length||Math.hypot(...p.map((n,i)=>n-points[0][i]))>6))points.push(p)
        if(points.length===2)break
      }
      renderer.draw(v,width,h,points,dark)
      const marks=compare(original,pixels()),error=gl.getError()
      renderer.dispose();renderer.dispose()
      return {width,theme,triangleCount:model.count,silhouette,rotation,reset,points:points.length,marks,error,gl:gl.getParameter(gl.VERSION)}
    },{width,theme})
    assert.ok(result.silhouette>1000);assert.ok(result.rotation>1000);assert.equal(result.reset,0)
    assert.equal(result.points,2);assert.ok(result.marks>12);assert.equal(result.error,0);assert.equal(result.triangleCount,768)
    await page.locator('canvas').screenshot({path:join(evidence,'model-'+theme+'-'+width+'.png')})
    results.push(result);await page.close()
  }
  await writeFile(join(evidence,'results.json'),JSON.stringify({browser:browser.version(),source:'desktop WebGL 1; synthetic 768 triangles; no WeChat runtime',results},null,2)+'\n')
  console.log(JSON.stringify(results))
}finally{await browser?.close();server.close()}
