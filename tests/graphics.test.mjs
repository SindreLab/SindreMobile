import test from 'node:test'
import assert from 'node:assert/strict'
import {fitPaths,getSvgOutline,previewHeight} from '../src/graphics/geometry.ts'
import {inspectSTL,readSTLSource} from '../src/graphics/stl-source.ts'
import {makePart} from '../examples/graphics-preview/part.ts'

test('轮廓保持真实比例和向上 y，空轮廓与错误输入不当作可绘制数据',()=>{
  assert.deepEqual(fitPaths([{points:[[-300,10],[-296,12]],closed:false}]),{
    width:1,height:.5,strokes:[{points:[[-.5,.25],[.5,-.25]],closed:false}]
  })
  assert.equal(fitPaths([]),null);assert.equal(fitPaths([{points:[[0,0]]}]),null)
  assert.throws(()=>fitPaths([{points:[[0,0],[NaN,2]]}]))
  assert.throws(()=>fitPaths([{points:[[1,1],[1,1]]}]))
  assert.equal(previewHeight(300),300);assert.equal(previewHeight(-1),248)
})
test('合成二进制 STL 与 ASCII 头可读，空或不匹配的记录表拒绝',()=>{
  const {bytes,faces}=makePart()
  assert.equal(bytes.byteLength,84+faces*50);assert.doesNotThrow(()=>inspectSTL(bytes))
  assert.doesNotThrow(()=>inspectSTL(new TextEncoder().encode('solid q\nendsolid q').buffer))
  assert.throws(()=>inspectSTL(bytes.slice(0,bytes.byteLength-1)))
})
test('内存源限额可调，不复制原始坐标，不把空内容当成功',async()=>{
  const {bytes}=makePart(), signal=new AbortController().signal
  assert.equal(await readSTLSource(bytes,bytes.byteLength,signal),bytes)
  await assert.rejects(readSTLSource(bytes,128,signal),/大小上限/)
  await assert.rejects(readSTLSource(new ArrayBuffer(0),32,signal),/为空/)
})

test('H5 和 Expo 的 SVG 命令相同；多条边界不串线、不把开线闭合',()=>{
  const f=fitPaths([
    {points:[[0,0],[4,0],[4,2]],closed:true},
    {points:[[1,.5],[2,1.5]]},
  ])
  const outline=getSvgOutline(f)
  assert.deepEqual(outline.paths,['M-0.5 0.25 L0.5 0.25 L0.5 -0.25 Z','M-0.25 0.125 L0 -0.125'])
  assert.equal(outline.viewBox.split(' ').length,4)
  assert.equal(outline.width / outline.height,2)
})
