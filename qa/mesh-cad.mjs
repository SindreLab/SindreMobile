// 从包声明的无渲染器入口加载，使用真实 Manifold 4 WASM 内核；没有模拟布尔结果或手机 GPU。
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import Module from 'manifold-3d'
import {makePart} from '../examples/graphics-preview/part.ts'
const sdk=createRequire(new URL('../package.json',import.meta.url))
const {createMeshBoolean,editTriangleMesh,editBinarySTL}=await import(pathToFileURL(sdk.resolve('sindremobile/graphics/mesh')).href)
const boolean=createMeshBoolean(await Module())

function cube(x=0,y=0,z=0,s=1){
  const vertices=[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]]
  return {positions:vertices.flatMap(p=>[x+p[0]*s,y+p[1]*s,z+p[2]*s]),
    indices:[0,2,1,0,3,2, 4,5,6,4,6,7, 0,1,5,0,5,4, 1,2,6,1,6,5, 2,3,7,2,7,6, 3,0,4,3,4,7]}
}
function volume(m){
  const p=m.positions,t=m.indices,o=p.slice(0,3)
  let v=0
  for(let i=0;i<t.length;i+=3){
    const [a,b,c]=Array.from(t.slice(i,i+3),j=>[p[3*j]-o[0],p[3*j+1]-o[1],p[3*j+2]-o[2]])
    v+=a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0])
  }
  return v/6
}
function binary(m) {
  const n=m.indices.length/3, bytes=new ArrayBuffer(84+50*n), v=new DataView(bytes)
  v.setUint32(80,n,true)
  for(let f=0;f<n;f++){
    for(let k=0;k<3;k++)for(let j=0;j<3;j++)
      v.setFloat32(96+50*f+12*k+4*j,m.positions[3*m.indices[3*f+k]+j],true)
    v.setUint16(84+f*50+48,0x8111,true)
  }
  return bytes
}
function readBinary(bytes) {
  const v=new DataView(bytes), n=v.getUint32(80,true), positions=[], indices=[]
  assert.equal(bytes.byteLength,84+50*n)
  for(let f=0;f<n;f++)for(let k=0;k<3;k++){
    indices.push(indices.length)
    for(let j=0;j<3;j++)positions.push(v.getFloat32(96+50*f+12*k+4*j,true))
  }
  return {positions,indices}
}
function closeTo(actual,expected,tol=1e-7){assert.ok(Math.abs(actual-expected)<tol,`期望 ${expected}，实得 ${actual}`)}
function closed(m) {
  const edges=new Map()
  for(let f=0;f<m.indices.length;f+=3){
    const [a,b,c]=Array.from(m.indices.slice(f,f+3),i=>Array.from(m.positions.slice(3*i,3*i+3)).join(','))
    for(const [p,q] of [[a,b],[b,c],[c,a]]){
      const key=p<q?p+'/'+q:q+'/'+p, side=p<q?0:1
      const count=edges.get(key)??[0,0];count[side]++;edges.set(key,count)
    }
  }
  for(const n of edges.values())assert.deepEqual(n,[1,1])
}

test('同一公开入口：球形笔刷按原模型半径平滑衰减，之后才应用仿射；不改动源网格',()=>{
  const m={positions:[0,0,0,1,0,0,2,0,0,0,3,0],indices:[0,1,3,1,2,3]}, before=structuredClone(m)
  const r=editTriangleMesh(m,{brush:{center:[0,0,0],radius:2,offset:[0,0,-2]},
    matrix:[1,0,0,0,0,1,0,0,0,0,2,1,0,0,0,1],removeFaces:[0]})
  assert.deepEqual([...r.positions],[0,0,-3,1,0,-1,2,0,1,0,3,1]); assert.deepEqual([...r.indices],[1,2,3]);assert.deepEqual(m,before)
  for(const brush of [{center:[NaN,0,0],radius:1,offset:[0,0,1]},{center:[0,0,0],radius:0,offset:[0,0,1]},{center:[0,0,0],radius:1,offset:[0,Infinity,1]}])
    assert.throws(()=>editTriangleMesh(m,{brush}),RangeError)
})
test('真实二进制 STL 笔刷：重复坐标不撕缝，保留面属性，重新计算法向',async()=>{
  const source=binary(cube()), copy=source.slice(0), brush={center:[1,1,1],radius:.85,offset:[.2,.1,.2]}
  const result=await editBinarySTL(source,{brush})
  assert.deepEqual(source,copy);assert.notDeepEqual(result,source)
  const decoded=readBinary(result); closed(decoded)
  const v=new DataView(result)
  for(let f=0;f<12;f++){ const at=84+50*f;closeTo(Math.hypot(v.getFloat32(at,true),v.getFloat32(at+4,true),v.getFloat32(at+8,true)),1,2e-6);assert.equal(v.getUint16(at+48,true),0x8111) }
})
test('真实 Manifold 并/交/差：与解析体积一致，闭合方向正确；源输入不变',()=>{
  const a=cube(), b=cube(.4,.4,.4), originals=structuredClone([a,b]), common=.6**3
  for(const [op,expected] of [['union',2-common],['intersect',common],['subtract',1-common]]){
    const result=boolean(op,a,b); assert.ok(result); closed(result);closeTo(volume(result),expected,2e-5)
  }
  assert.deepEqual([a,b],originals)
})
test('重合/分离/包含：合法空结果与错误区分开，内腔朝向保留',()=>{
  assert.equal(boolean('intersect',cube(),cube(1)),null); assert.equal(boolean('intersect',cube(),cube(3)),null); assert.equal(boolean('subtract',cube(),cube()),null)
  const joined=boolean('union',cube(),cube(3));closed(joined);closeTo(volume(joined),2)
  const cavity=boolean('subtract',cube(0,0,0,4),cube(1,1,1));closed(cavity);closeTo(volume(cavity),63)
})
test('二进制 STL 与数值混合：输出跟随左操作数，STL 实际能按 SDK 重读，新面不冒用属性',async()=>{
  const a=binary(cube()), original=a.slice(0), b=cube(.5)
  const result=boolean('subtract',a,b);assert.ok(result instanceof ArrayBuffer)
  assert.deepEqual(a,original);assert.deepEqual(await editBinarySTL(result),result)
  const geometry=readBinary(result);closed(geometry);closeTo(volume(geometry),.5)
  const v=new DataView(result);for(let f=0;f<v.getUint32(80,true);f++)assert.equal(v.getUint16(84+50*f+48,true),0)
  const asNumbers=boolean('intersect',b,a);assert.ok(asNumbers.indices instanceof Uint32Array)
  closeTo(volume(asNumbers),.5);closed(asNumbers)
})
test('远离原点的数值网格不丢掉模型单位，输入尺度不同不混用',()=>{
  const a=cube(1e6,-2e6,3e6,2), b=cube(1e6+1,-2e6,3e6,2)
  const result=boolean('intersect',a,b);closed(result);closeTo(volume(result),4,2e-7)
})
test('缺内核、开口、反向、重叠三角、坏索引、截断 STL 与超额明确报错',()=>{
  const a=cube()
  assert.throws(()=>createMeshBoolean({}),{name:'TypeError',code:'unsupported'})
  assert.throws(()=>createMeshBoolean({setup(){}}),{name:'TypeError',code:'unsupported'})
  assert.deepEqual([...editTriangleMesh(a).indices],a.indices) // 缺内核不破坏基础编辑
  assert.throws(()=>boolean('invalid',a,a),RangeError)
  assert.throws(()=>boolean('union',{...a,indices:a.indices.slice(3)},a),RangeError)
  assert.throws(()=>boolean('union',{...a,indices:[...a.indices].reverse()},a),RangeError)
  assert.throws(()=>boolean('union',{...a,indices:[...a.indices,...a.indices]},a),RangeError)
  assert.throws(()=>boolean('union',{...a,indices:[99,1,2]},a),RangeError)
  assert.throws(()=>boolean('union',binary(a).slice(0,-1),a),RangeError)
  assert.throws(()=>boolean('union',a,a,{maxFaces:23}),/输入超过/)
  assert.throws(()=>boolean('union',a,a,{maxFaces:NaN}),RangeError)
  assert.throws(()=>boolean('union',a,cube(.4,.4,.4),{maxFaces:24}),/输出超过/)
  assert.throws(()=>boolean('union',a,a,{maxFaces:-1}),RangeError)
})

test('仓库实际预览入口的 768 面偏心通孔衬套：三处切面分割后，实写 STL 逐边闭合、总体积守恒',()=>{
  const {bytes,faces}=makePart(), before=bytes.slice(0), whole=volume(readBinary(bytes)); assert.equal(faces,768)
  for(const x of [0,2.7,4.25]){
    const cutter=cube(x,-25,-25,50)
    const outside=readBinary(boolean('subtract',bytes,cutter)), inside=readBinary(boolean('intersect',bytes,cutter))
    closed(outside);closed(inside);assert.ok(volume(outside)>0 && volume(inside)>0)
    closeTo((volume(outside)+volume(inside))/whole,1,2e-8)
  }
  assert.deepEqual(bytes,before)
})

test('float32 STL 不能表示极薄远坐标结果时明确报错，双精度数值网格仍有体积',()=>{
  const left=cube(1e6,0,0,2), cutter=cube(1e6+.001,-1,-1,5)
  const thin=boolean('subtract',left,cutter);closed(thin);closeTo(volume(thin),.004,1e-8)
  assert.throws(()=>boolean('subtract',binary(left),cutter),RangeError)
})

if (process.env.SINDRE_CAD_BROWSER==='1') test('真实 Chromium：选择 STL、点击雕刻/切割、保存并核对下载的文件',async()=>{
  const {createServer}=await import('node:http'), {readFile}=await import('node:fs/promises')
  const {once}=await import('node:events'), {stripTypeScriptTypes}=await import('node:module'), {resolve,dirname}=await import('node:path')
  const {chromium}=await import('playwright-core'), dev=createRequire(import.meta.url)
  const sdkPath=sdk.resolve('sindremobile/graphics/mesh')
  const files=new Map([
    ['/sdk/mesh.ts',sdkPath], ['/sdk/mesh-edit.ts',resolve(dirname(sdkPath),'mesh-edit.ts')],
    ['/sdk/portable-stl.ts',resolve(dirname(sdkPath),'portable-stl.ts')],
    ['/kernel/manifold.js',dev.resolve('manifold-3d/manifold.js')], ['/kernel/manifold.wasm',dev.resolve('manifold-3d/manifold.wasm')]
  ])
  const pageHTML=`<!doctype html><meta charset="utf-8"><title>网格编辑验收</title>
    <script type="importmap">{"imports":{"sindremobile/graphics/mesh":"/sdk/mesh.ts","manifold-3d":"/kernel/manifold.js"}}</script>
    <label>模型 <input type="file" accept=".stl"></label><button disabled>雕刻并切割</button><a hidden download="edited.stl">保存 STL</a><output></output>
    <script type="module">
    import Module from 'manifold-3d'; import {createMeshBoolean,editBinarySTL} from 'sindremobile/graphics/mesh'
    const boolean=createMeshBoolean(await Module()),input=document.querySelector('input'),button=document.querySelector('button'),link=document.querySelector('a')
    input.onchange=()=>button.disabled=!input.files.length
    button.onclick=async()=>{try{
      const bytes=await input.files[0].arrayBuffer()
      const edited=await editBinarySTL(bytes,{brush:{center:[16,0,2.1],radius:2,offset:[0,0,-0.25]}})
      const cutter=${JSON.stringify(cube(2.7,-25,-25,50))}, part=boolean('subtract',edited,cutter)
      if(!part)throw Error('意外的空结果')
      link.href=URL.createObjectURL(new Blob([part],{type:'model/stl'}));link.hidden=false
    }catch(err){document.querySelector('output').textContent=err.message}}
    document.documentElement.dataset.ready='true'
    </script>`
  const server=createServer(async(req,res)=>{
    try{
      const path=(req.url??'').split('?')[0], target=files.get(path)
      if(path==='/'){res.setHeader('Content-Type','text/html;charset=utf-8');res.end(pageHTML);return}
      if(!target){res.writeHead(404).end();return}
      if(path.endsWith('.wasm')){res.setHeader('Content-Type','application/wasm');res.end(await readFile(target));return}
      const code=await readFile(target,'utf8')
      res.setHeader('Content-Type','text/javascript;charset=utf-8')
      res.end(path.endsWith('.ts')?stripTypeScriptTypes(code):code)
    }catch(err){res.writeHead(500).end(String(err))}
  })
  server.listen(0,'127.0.0.1');await once(server,'listening')
  let browser
  try{
    browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined})
    const page=await browser.newPage({acceptDownloads:true})
    const pageErrors=[];page.on('pageerror',e=>pageErrors.push(e.message))
    await page.goto('http://127.0.0.1:'+server.address().port)
    await page.locator('html[data-ready=true]').waitFor()
    const original=makePart().bytes
    await page.getByLabel('模型').setInputFiles({name:'bushing.stl',mimeType:'model/stl',buffer:Buffer.from(original)})
    await page.getByRole('button',{name:'雕刻并切割'}).click()
    const downloaded=page.waitForEvent('download')
    await page.getByRole('link',{name:'保存 STL'}).click()
    const download=await downloaded, data=await readFile(await download.path())
    const result=readBinary(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength))
    assert.equal(download.suggestedFilename(),'edited.stl');closed(result)
    const reference=boolean('subtract',await editBinarySTL(original,{brush:{center:[16,0,2.1],radius:2,offset:[0,0,-0.25]}}),cube(2.7,-25,-25,50))
    assert.deepEqual(data,Buffer.from(reference));assert.deepEqual(pageErrors,[])
  }finally{try{await browser?.close()}finally{await new Promise(d=>server.close(d))}}
})
