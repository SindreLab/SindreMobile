import test from 'node:test'
import assert from 'node:assert/strict'
import { prepareMiniModel, miniCamera, pickMiniSurface } from '../src/graphics/mini-model.ts'
import { makePart } from '../examples/graphics-preview/part.ts'

function make(tris){
  const b=new ArrayBuffer(84+tris.length*50),view=new DataView(b);view.setUint32(80,tris.length,true)
  tris.forEach((t,i)=>t.forEach((v,j)=>view.setFloat32(84+i*50+12+4*j,v,true)))
  return b
}
const straight={yaw:0,pitch:0,zoom:1},w=320,h=200
test('准确选择较前的遮挡表面；始终返回原坐标，背景和边界外不产生测量',()=>{
  const tri=(z)=>[100,200,z,102,200,z,101,202,z]
  const m=prepareMiniModel(make([tri(-2),tri(5)]))
  const p=pickMiniSurface(m,straight,w,h,w/2,h/2)
  assert.deepEqual(p,[101,201,5]);assert.equal(pickMiniSurface(m,straight,w,h,1,1),null)
  assert.equal(pickMiniSurface(m,straight,w,h,w+1,90),null)
  assert.equal(pickMiniSurface(m,{yaw:Math.PI,pitch:0,zoom:2},w,h,w/2,h/2)[2],-2)
})
test('移动端和高 DPI 取同一解；孔洞中央无交点，单位不被归一化改变',()=>{
 const model=prepareMiniModel(makePart().bytes), c=miniCamera(straight,w,h)
 const project=(x,y)=>[(1+(x-model.center[0])/model.radius*c.sx)*w/2,(1-(y-model.center[1])/model.radius*c.syScreen)*h/2]
 assert.equal(pickMiniSurface(model,straight,w,h,...project(3,0)),null)
 const xy=project(-9,1),p=pickMiniSurface(model,straight,w,h,...xy)
 assert.ok(Math.abs(p[0]+9)<1e-5&&Math.abs(p[1]-1)<1e-5&&Math.abs(p[2]-2.8)<1e-5)
 const d=pickMiniSurface(model,straight,2*w,2*h,2*xy[0],2*xy[1]);assert.deepEqual(d,p)
})
test('预算、ASCII、无几何、截短与非法顶点分别拒绝，不构造空视图',()=>{
 const {bytes}=makePart()
 for(const [b,max] of [[bytes,100],[bytes.slice(0,-1)],[make([])],[make([[2,2,2,2,2,2,2,2,2]])],[make([[0,0,0,1,0,0,0,1,NaN]])],[new TextEncoder().encode('solid name').buffer]])
  assert.throws(()=>prepareMiniModel(b,max))
})
