import test from 'node:test'
import assert from 'node:assert/strict'
import { fitImage, imagePointAt, imageOverlays } from '../src/graphics/annotation.ts'
import { editImage, composeImage } from '../src/graphics/image-processing.ts'
import { chartLines } from '../src/graphics/chart.ts'
import { editTriangleMesh } from '../src/graphics/mesh-edit.ts'
import { getGraphicsCapabilities } from '../src/graphics/capabilities.ts'

test('非方形图像的屏幕边距、触点和标记叠加共享坐标',()=>{
 const v=fitImage(640,400,320,300)
 assert.deepEqual(v,{width:640,height:400,scale:.5,left:0,top:50})
 assert.deepEqual(imagePointAt(v,150,200),[300,300]);assert.equal(imagePointAt(v,22,49),null)
 assert.equal(imagePointAt(v,10,250),null);assert.equal(fitImage(0,4,10,10),null)
 const glyphs=imageOverlays(v,[{kind:'distance',from:[1,1],to:[4,5]}],[3,7])
 assert.equal(glyphs.length,4);assert.equal(glyphs[0].width,2.5);assert.equal(glyphs[0].angle,Math.atan2(4,3))
})
const rgba=(w,h,a)=>({width:w,height:h,data:Uint8ClampedArray.from(a)})
test('裁剪、旋转、镜像按原图像素操作，不改变原数据',()=>{
 const p=rgba(3,2,[10,0,0,255,20,0,0,255,30,0,0,255,40,0,0,255,50,0,0,255,60,0,0,255])
 const red=i=>[...i.data].filter((_,k)=>k%4===0)
 assert.deepEqual(red(editImage(p,{crop:[1,0,2,2],turn:90})),[50,20,60,30])
 assert.deepEqual(red(editImage(p,{flipX:true,flipY:true})),[60,50,40,30,20,10])
 assert.deepEqual(red(editImage(p,{turn:270})),[30,60,20,50,10,40])
 assert.equal(red(editImage(p,{grayscale:true}))[0],2)
 assert.deepEqual(red(p),[10,20,30,40,50,60])
 for(const opt of [{crop:[3,2,1,1]},{turn:32},{maxPixels:5}])assert.throws(()=>editImage(p,opt),RangeError)
})
test('source-over：裁溢界、隐藏图层、保持 alpha 和源图',()=>{
 const base=rgba(1,1,[0,0,255,255]),over=rgba(2,1,[1,0,0,255,255,0,0,255])
 assert.deepEqual([...composeImage(base,[{image:over,left:-1,opacity:.5},{image:over,visible:false}]).data],[128,0,128,255])
 assert.deepEqual([...base.data],[0,0,255,255])
 assert.deepEqual([...composeImage(rgba(1,1,[0,0,0,0]),[{image:over,left:-1,opacity:.5}]).data],[255,0,0,128])
 assert.throws(()=>composeImage(base,[{image:over,opacity:2}]),RangeError)
})
test('折线保留空档，不把缺观测画成真实数据',()=>{
 assert.deepEqual(chartLines([5,5,null,5,5],{aspect:4}),[{points:[[0,.5],[1,.5]]},{points:[[3,.5],[4,.5]]}])
 assert.deepEqual(chartLines([null,3,null]),[]);assert.throws(()=>chartLines([1,NaN]),RangeError)
})
test('原网格不变，镜像翻转绕向；删除面索引、溢出受检',()=>{
 const mesh={positions:[0,0,0,1,0,0,0,1,0,1,1,0],indices:[0,1,2,1,3,2]}
 const out=editTriangleMesh(mesh,{matrix:[-1,0,0,3,0,1,0,0,0,0,1,0,0,0,0,1],removeFaces:[1]})
 assert.deepEqual([...out.indices],[0,2,1]);assert.deepEqual([...out.positions].slice(0,6),[3,0,0,2,0,0])
 assert.deepEqual(mesh.indices,[0,1,2,1,3,2]);assert.throws(()=>editTriangleMesh(mesh,{removeFaces:[2]}),RangeError)
 assert.throws(()=>editTriangleMesh({...mesh,indices:[0,1,15]}),RangeError)
 assert.throws(()=>editTriangleMesh({positions:[1e308,1,1],indices:[]},{matrix:[2,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}),RangeError)
})
test('非图形环境只读能力查询不创建绘制上下文',()=>{
 const c=getGraphicsCapabilities();assert.equal(c.modelPreview,'unsupported');assert.equal(c.imageAnnotation,'unsupported')
})
