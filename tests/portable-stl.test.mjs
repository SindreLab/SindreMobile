import test from 'node:test'
import assert from 'node:assert/strict'
import { editSTL } from '../src/graphics/edit-stl.ts'
import { editTriangleMesh } from '../src/graphics/mesh-edit.ts'
import { getGraphicsCapabilities as nativeSupport } from '../src/graphics/capabilities.native.ts'
import { makePart } from '../examples/graphics-preview/part.ts'

function facets(list) {
  const b = new ArrayBuffer(84+50*list.length), v = new DataView(b)
  const id = new TextEncoder().encode('solid binary test, opaque header')
  new Uint8Array(b).set(id)
  v.setUint32(80,list.length,true)
  list.forEach((p,i) => {
    const base=84+50*i
    v.setFloat32(base,17,true) // 不信文件内未归一化的旧法向
    p.forEach((coord,j)=>v.setFloat32(base+12+4*j,coord,true))
    v.setUint16(base+48,0x8100+i,true)
  })
  return b
}
function vertices(b,face=0) {
  const view=new DataView(b)
  return Array.from({length:9},(_,j)=>view.getFloat32(84+face*50+12+4*j,true))
}
const closed = [[0,0,0, 1,0,0, 0,1,0],[0,0,2, 2,0,2, 0,3,2]]

test('移动入口无需 Three；按原面号删除，保留头和对应属性，原始内存不变',async()=>{
  const b=facets(closed), before=b.slice(0)
  const out=await editSTL(b,{removeFaces:[0,0]})
  assert.notEqual(b,out);assert.deepEqual(b,before)
  assert.equal(out.byteLength,134);assert.equal(new DataView(out).getUint32(80,true),1)
  assert.deepEqual(new Uint8Array(out,0,80),new Uint8Array(b,0,80))
  assert.equal(new DataView(out).getUint16(132,true),0x8101)
  assert.deepEqual(vertices(out),closed[1])
  assert.equal(new DataView(out).getFloat32(92,true),1)
  assert.deepEqual(nativeSupport().stlEdit,'conditional')
})

test('各向异性镜像 + 平移与数值 mesh 等价，法向与最终绕向一致',async()=>{
  const matrix=[-2,0,0,3, 0,1,1,4, 0,0,4,-6, 0,0,0,1]
  const b=facets([[0,0,0, 1,0,0, 0,1,2]])
  const out=await editSTL(b,{matrix})
  const geom=editTriangleMesh({positions:vertices(b),indices:[0,1,2]},{matrix})
  const expected=[...geom.indices].flatMap(i=>[...geom.positions.slice(3*i,3*i+3)])
  assert.deepEqual(vertices(out),expected)
  const v=new DataView(out)
  assert.ok(Math.abs(v.getFloat32(88,true) - (-8/Math.sqrt(73)))<1e-6)
  assert.ok(Math.abs(v.getFloat32(92,true) - 3/Math.sqrt(73))<1e-6)
})

test('空面、截断文件、无效输入、字节预算、越界删除和溢出均明确失败',async()=>{
  const b=facets(closed)
  for (const [bytes,opts] of [
    [facets([]),{}],[b.slice(0,-1),{}],[b,{maxBytes:83}],[b,{maxBytes:0}],
    [b,{removeFaces:[0,1]}],[b,{removeFaces:[2]}],[b,{removeFaces:[.5]}],
    [facets([[NaN,0,0,1,0,0,0,1,0]]),{}],
    [b,{matrix:[1e100,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}],
    [b,{matrix:[1,0,0,0,0,0,0,0,0,0,1,0,0,0,0,1]}]
  ]) await assert.rejects(editSTL(bytes,opts),RangeError)
})

test('文本格式的降级与坏二进制分开；不依赖 TextDecoder',async()=>{
  const text=new TextEncoder().encode('\uFEFF  solid part\nendsolid part\n')
  await assert.rejects(editSTL(text.buffer),{code:'unsupported_format'})
  await assert.rejects(editSTL(new Uint8Array([0,1,0]).buffer),RangeError)
  const b=facets([Array(9).fill(3)])
  const out=await editSTL(b);assert.deepEqual([84,88,92].map(n=>new DataView(out).getFloat32(n,true)),[0,0,0])
})

test('公开示例真实 768 面二进制：编辑后的副本可以再次读取',async()=>{
  const {bytes,faces}=makePart()
  assert.equal(faces,768)
  const edited=await editSTL(bytes,{removeFaces:[17]})
  assert.equal(edited.byteLength,84+767*50)
  const second=await editSTL(edited)
  assert.deepEqual(second,edited)
})

test('与锁定版 Three 官方 STLLoader/STLExporter 双向互读，无需 WebGL',async()=>{
  const [{STLLoader},{STLExporter},{BufferGeometry,Float32BufferAttribute,Mesh,MeshBasicMaterial}] = await Promise.all([
    import('three/addons/loaders/STLLoader.js'), import('three/addons/exporters/STLExporter.js'), import('three')
  ])
  const mesh=new BufferGeometry(), material=new MeshBasicMaterial()
  let decoded
  try {
    mesh.setAttribute('position',new Float32BufferAttribute(closed.flat(),3))
    const binary=new STLExporter().parse(new Mesh(mesh,material),{binary:true})
    const bytes=binary.buffer.slice(binary.byteOffset,binary.byteOffset+binary.byteLength)
    const edited=await editSTL(bytes,{removeFaces:[0]})
    decoded=new STLLoader().parse(edited)
    assert.deepEqual([...decoded.getAttribute('position').array],closed[1])
    assert.deepEqual([...decoded.getAttribute('normal').array],[0,0,1,0,0,1,0,0,1])
  } finally { decoded?.dispose(); mesh.dispose(); material.dispose() }
})
