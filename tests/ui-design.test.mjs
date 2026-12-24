import test from 'node:test'
import assert from 'node:assert/strict'
import {resolveTheme,nestTheme,createGesture,readableForeground} from '../src/ui/design.ts'
import {sliderRange,sliderValue,progressValue} from '../src/ui/controls-common.ts'

test('三套主题、单双模式、独立配置，紧凑仍是 44px 触区',()=>{
  assert.equal(new Set(['modern','premium','studio'].map(theme=>resolveTheme({theme}).colors.accent)).size,3)
  assert.equal(resolveTheme({mode:'system'},'dark').mode,'dark')
  assert.equal(resolveTheme({theme:'studio',density:'comfortable',radius:'sharp',motion:'spring',material:'elevated'}).controlHeight,54)
  assert.equal(resolveTheme({theme:'studio'}).controlHeight,44)
  assert.equal(resolveTheme({radius:'soft'}).radius,16)
  assert.equal(resolveTheme({motion:'spring'},'dark',true).duration,0)
})
test('局部主题不继承父级推导结果；显式品牌色依然可继承',()=>{
  const defaultParent=resolveTheme({theme:'modern'})
  assert.equal(resolveTheme(nestTheme(defaultParent,{theme:'premium'})).colors.accent,resolveTheme({theme:'premium'}).colors.accent)
  const branded=resolveTheme({theme:'modern',brand:'#102030'})
  assert.equal(resolveTheme(nestTheme(branded,{theme:'studio'})).colors.accent,'#102030')
  assert.equal(resolveTheme(nestTheme(resolveTheme({motion:'none'}),{motion:'spring'})).motion,'spring')
})
test('品牌色自动选择可读前景，拒绝无效颜色',()=>{
  assert.equal(readableForeground('#ffffff'),'#000000')
  assert.equal(readableForeground('#020305'),'#ffffff')
  assert.equal(resolveTheme({brand:'#777777'}).colors['on-accent'],'#000000')
  assert.throws(()=>resolveTheme({brand:'url(sensitive)'}),TypeError)
})
test('合法滑条步长、上下限以及未知进度',()=>{
  assert.deepEqual(sliderRange(0,10,2),{min:0,max:10,step:2})
  assert.equal(sliderValue(5,0,10,2),6)
  assert.equal(sliderValue(-2,0,10,2),0)
  assert.equal(sliderValue(10,0,10,3),10)
  assert.equal(sliderValue(NaN,0,10,2),0)
  assert.equal(progressValue(Infinity),undefined)
  assert.equal(progressValue(110),100)
})
const p=(id,x,y)=>({id,x,y})
test('单指平移和双指缩放，无额外触点位置跳变，取消后不残留',()=>{
  const out=[],g=createGesture(f=>out.push(f))
  g.update([p(1,0,0)]);g.update([p(1,10,4)])
  assert.equal(out.at(-1).dx,10)
  g.update([p(1,10,4),p(2,30,4)]);assert.equal(out.at(-1).dx,10)
  g.update([p(1,0,4),p(2,40,4)]);assert.equal(out.at(-1).scale,2)
  g.update([p(2,40,4)]);assert.equal(out.at(-1).scale,2)
  g.finish(true);assert.equal(out.at(-1).kind,'cancel');g.finish()
  g.update([p(3,100,100)]);assert.deepEqual([out.at(-1).dx,out.at(-1).scale,out.at(-1).kind],[0,1,'start'])
})
test('双指旋转跨过 180° 连续，非法输入清理',()=>{
  const out=[],g=createGesture(f=>out.push(f))
  for(const degrees of [0,90,170,190,270,360]) {
    const radians=degrees*Math.PI/180
    g.update([p(1,0,0),p(2,Math.cos(radians),Math.sin(radians))])
  }
  assert.ok(Math.abs(out.at(-1).rotation-2*Math.PI)<1e-8)
  g.update([p(1,NaN,0)]);assert.equal(out.at(-1).kind,'cancel')
})
