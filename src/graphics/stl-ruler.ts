import { BufferGeometry, Float32BufferAttribute, Line, LineBasicMaterial, Mesh, Points, PointsMaterial, Raycaster, Vector2, Vector3, type Camera, type Scene } from 'three'
import type { ModelMeasurement, ModelPoint } from './geometry'

export type RulerState = { count:number; missed:boolean; result:ModelMeasurement|null }
export type RulerControls = { enable:(v:boolean)=>void; clear:()=>void; dispose:()=>void }
export const emptyRuler = ():RulerState=>({count:0,missed:false,result:null})

/** 只在用户选择测距时射线拾取最前表面。显示几何是归一化的，但返回原 STL 坐标。 */
export function createRuler(canvas:HTMLCanvasElement,camera:Camera,mesh:Mesh,scene:Scene,center:Vector3,extent:number,
  setOrbit:(enabled:boolean)=>void,render:()=>void,emit:(state:RulerState)=>void):RulerControls {
  const geometry=new BufferGeometry(),attr=new Float32BufferAttribute(new Float32Array(6),3)
  const pm=new PointsMaterial({color:0x077f9a,size:9,sizeAttenuation:false,depthTest:false})
  // 圆靶与透明外环避免方形像素挡住原始表面；点始终保持屏幕尺寸。
  pm.transparent=true
  pm.onBeforeCompile=shader=>{shader.fragmentShader=shader.fragmentShader.replace('#include <alphatest_fragment>',
    'float r=length(gl_PointCoord-.5); if(r>.49)discard; diffuseColor.rgb=mix(diffuseColor.rgb,vec3(1.),smoothstep(.26,.36,r)); diffuseColor.a*=1.-smoothstep(.42,.49,r);\n#include <alphatest_fragment>')}
  const lm=new LineBasicMaterial({color:0x126e83,depthTest:false}),markers=new Points(geometry,pm),line=new Line(geometry,lm)
  geometry.setAttribute('position',attr);geometry.setDrawRange(0,0)
  markers.frustumCulled=false;line.frustumCulled=false;markers.renderOrder=12;line.renderOrder=11
  scene.add(line,markers)
  const ray=new Raycaster(),points:Vector3[]=[]
  let enabled=false,pointer:{id:number;x:number;y:number}|null=null,result:ModelMeasurement|null=null
  const update=()=>{geometry.setDrawRange(0,points.length);line.visible=points.length===2
    points.forEach((p,i)=>attr.setXYZ(i,p.x,p.y,p.z));attr.needsUpdate=true;render()}
  function clear(){points.length=0;result=null;update();emit(emptyRuler())}
  function pick(x:number,y:number) {
    if(!enabled)return
    ray.setFromCamera(new Vector2(x,y),camera)
    const hit=ray.intersectObject(mesh,false)[0]
    if(!hit){emit({count:points.length,missed:true,result});return}
    if(points.length===2){points.length=0;result=null}
    if(points.length && points[0].distanceToSquared(hit.point)<1e-18)return
    points.push(hit.point.clone());update()
    if(points.length===2){
      const original=points.map(p=>p.clone().multiplyScalar(extent/2).add(center))
      const triple=(p:Vector3):ModelPoint=>[p.x,p.y,p.z]
      result={from:triple(original[0]),to:triple(original[1]),distance:original[0].distanceTo(original[1])}
    }
    emit({count:points.length,missed:false,result})
  }
  const down=(e:PointerEvent)=>{if(!enabled||!e.isPrimary||e.button!==0){pointer=null;return}pointer={id:e.pointerId,x:e.clientX,y:e.clientY}}
  const up=(e:PointerEvent)=>{const p=pointer;pointer=null
    if(!p||p.id!==e.pointerId||!e.isPrimary||Math.hypot(e.clientX-p.x,e.clientY-p.y)>6)return
    const r=canvas.getBoundingClientRect()
    if(!r.width||!r.height||e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)return
    pick(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height)}
  const cancel=()=>{pointer=null},key=(e:KeyboardEvent)=>{
    if(enabled&&(e.key==='Enter'||e.key===' ')&&!e.repeat){e.preventDefault();pick(0,0)}
    if(enabled&&e.key==='Escape'){e.preventDefault();clear()}
  }
  canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointerup',up)
  canvas.addEventListener('pointercancel',cancel);canvas.addEventListener('keydown',key)
  return {clear,enable(v){enabled=v;pointer=null;setOrbit(!v);canvas.style.cursor=v?'crosshair':''},
    dispose(){canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointerup',up)
      canvas.removeEventListener('pointercancel',cancel);canvas.removeEventListener('keydown',key)
      scene.remove(line,markers);geometry.dispose();lm.dispose();pm.dispose();canvas.style.cursor=''}}
}
