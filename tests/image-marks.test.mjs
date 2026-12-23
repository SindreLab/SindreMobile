import test from 'node:test'
import assert from 'node:assert/strict'
import { getImageDistance, isImagePoint, isImageMark } from '../src/graphics/annotation.ts'

test('未标定仅返回像素；均匀 / 非等距标定得到真实二维直线距离',()=>{
  assert.deepEqual(getImageDistance([11,18],[14,22]),{value:5,unit:'px'})
  assert.deepEqual(getImageDistance([11,18],[14,22],.2),{value:1,unit:'mm'})
  assert.deepEqual(getImageDistance([0,0],[1,1],[3,4]),{value:5,unit:'mm'})
  assert.deepEqual(getImageDistance([4,7],[4,7]),{value:0,unit:'px'})
})
test('无效显式标定不能假冒毫米；未标定也拒绝无效坐标',()=>{
  for(const s of [0,-1,[2,0],[],[1,2,3],NaN,Infinity])assert.throws(()=>getImageDistance([0,0],[2,3],s),RangeError)
  assert.throws(()=>getImageDistance([NaN,0],[1,2]),RangeError)
})
test('边界以原图为准，跳过错误历史标注，不吸附黑边到图像内',()=>{
  const ok=p=>isImagePoint(p,20,10)
  assert.ok(ok([0,0])&&ok([19.99,9.999]))
  for(const p of [[-0.1,3],[20,3],[19,10],[NaN,0],null])assert.equal(ok(p),false)
  assert.ok(isImageMark({kind:'point',at:[1,2]},20,10))
  assert.ok(isImageMark({kind:'distance',from:[0,0],to:[19,9]},20,10))
  assert.equal(!!isImageMark({kind:'distance',from:[0,0],to:[20,10]},20,10),false)
  assert.equal(!!isImageMark({kind:'other'},20,10),false)
})
