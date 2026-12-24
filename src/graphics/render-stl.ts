import {
  AmbientLight, Box3, Color, DirectionalLight, DoubleSide, Mesh, MeshStandardMaterial,
  PerspectiveCamera, Scene, Spherical, Vector3, WebGLRenderer,
  type BufferGeometry,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { inspectSTL, readSTLSource } from './stl-source'
import { createRuler, type RulerControls, type RulerState } from './stl-ruler'
import type { ModelProps } from './geometry'

/** H5 按需加载官方 STLLoader 和 OrbitControls；无动画循环。卸载/换源中止读取并释放 WebGL。 */
export async function displaySTL(host:HTMLDivElement, {src,maxBytes=16*1024*1024,label='三维模型'}:ModelProps,
  signal:AbortSignal, instructions:string, onReady:(triangles:number,reset:()=>void,ruler?:RulerControls)=>void, onLost:()=>void,
  measurement?: (report:RulerState)=>void) {
  const bytes=await readSTLSource(src,maxBytes,signal)
  if(signal.aborted)return
  inspectSTL(bytes)
  let geometry:BufferGeometry|undefined, material:MeshStandardMaterial|undefined
  let renderer:WebGLRenderer|undefined, controls:OrbitControls|undefined, observer:ResizeObserver|undefined
  const canvas=document.createElement('canvas');canvas.className='sm-webgl-canvas'
  let frame=0, disposed=false
  const cleanups:Array<()=>void>=[]
  function dispose(){
    if(disposed)return
    disposed=true; cancelAnimationFrame(frame)
    observer?.disconnect();for(const fn of cleanups)fn()
    controls?.dispose();geometry?.dispose();material?.dispose()
    renderer?.dispose();if(renderer && !renderer.getContext().isContextLost())renderer.forceContextLoss()
    canvas.remove();signal.removeEventListener('abort',dispose)
  }
  signal.addEventListener('abort',dispose,{once:true})
  try {
    geometry=new STLLoader().parse(bytes)
    const positions=geometry.getAttribute('position')
    if(!positions || !positions.count || positions.count%3 || !positions.array.every(Number.isFinite))throw Error('模型没有有效的三角面。')
    const bounds=new Box3().setFromBufferAttribute(geometry.getAttribute('position') as import('three').BufferAttribute)
    const size=bounds.getSize(new Vector3()), maxExtent=Math.max(size.x,size.y,size.z)
    if(!Number.isFinite(maxExtent)||maxExtent<=0)throw Error('模型没有有效尺寸。')
    geometry.center();geometry.scale(2/maxExtent,2/maxExtent,2/maxExtent)
    geometry.computeVertexNormals(); geometry.computeBoundingSphere()
    const radius=geometry.boundingSphere!.radius
    const scene=new Scene(),camera=new PerspectiveCamera(35,1,.01,100)
    camera.up.set(0,0,1)
    renderer=new WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'})
    renderer.setClearColor(0x000000,0)
    material=new MeshStandardMaterial({color:new Color(0x839fba),metalness:0.18,roughness:0.48,side:DoubleSide})
    const mesh=new Mesh(geometry,material)
    scene.add(mesh,new AmbientLight(0xffffff,1.35))
    const key=new DirectionalLight(0xffffff,2.8);key.position.set(-2,-3,5)
    const fill=new DirectionalLight(0xcfdfff,1.2);fill.position.set(4,2,2);scene.add(key,fill)
    const orbit=controls=new OrbitControls(camera,canvas)
    orbit.enableDamping=false;orbit.enablePan=false
    orbit.minDistance=radius*1.05;orbit.maxDistance=radius*15
    let fit=true
    const draw=()=>{frame=0;if(!disposed)renderer!.render(scene,camera)}
    const schedule=()=>{if(!frame && !disposed)frame=requestAnimationFrame(draw)}
    const reset=()=>{
      const yf=camera.fov*Math.PI/360
      const limiting=Math.min(yf,Math.atan(Math.tan(yf)*camera.aspect))
      camera.position.set(1.35,-1.7,1.45).normalize().multiplyScalar(radius*1.10/Math.sin(limiting))
      orbit.target.set(0,0,0);orbit.update();schedule()
    }
    let lastWidth=0,lastHeight=0,lastRatio=0
    const resize=()=>{
      const w=host.clientWidth,h=host.clientHeight
      if(!w || !h)return
      if(disposed)return
      const ratio=Math.min(window.devicePixelRatio||1,2,4096/w,4096/h)
      if(lastWidth===w && lastHeight===h && ratio===lastRatio)return
      lastWidth=w;lastHeight=h;lastRatio=ratio
      renderer!.setDrawingBufferSize(w,h,ratio);camera.aspect=w/h;camera.updateProjectionMatrix()
      if(fit){reset();fit=false} else schedule()
    }
    const onKey=(e:KeyboardEvent)=>{
      if(e.altKey||e.ctrlKey||e.metaKey)return
      if(e.key==='Home'){e.preventDefault();reset();return}
      const s=new Spherical().setFromVector3(new Vector3(camera.position.x,camera.position.z,-camera.position.y))
      switch(e.key){
        case 'ArrowLeft': s.theta-=0.18;break
        case 'ArrowRight': s.theta+=0.18;break
        case 'ArrowUp': s.phi-=0.13;break
        case 'ArrowDown': s.phi+=0.13;break
        case '+':case '=':s.radius=Math.max(orbit.minDistance,s.radius*.9);break
        case '-':s.radius=Math.min(orbit.maxDistance,s.radius/.9);break
        default:return
      }
      e.preventDefault();const v=new Vector3().setFromSpherical(s.makeSafe())
      camera.position.set(v.x,-v.z,v.y);orbit.update();schedule()
    }
    const lost=(event:Event)=>{event.preventDefault();dispose();if(!signal.aborted)onLost()}
    canvas.tabIndex=0;canvas.setAttribute('role','img');canvas.setAttribute('aria-label',label)
    canvas.setAttribute('aria-describedby',instructions);canvas.addEventListener('keydown',onKey)
    canvas.addEventListener('webglcontextlost',lost)
    cleanups.push(()=>canvas.removeEventListener('keydown',onKey),()=>canvas.removeEventListener('webglcontextlost',lost))
    orbit.addEventListener('change',schedule)
    host.appendChild(canvas);resize();draw()
    observer=new ResizeObserver(resize);observer.observe(host)
    const ruler=measurement?createRuler(canvas,camera,mesh,scene,bounds.getCenter(new Vector3()),maxExtent,
      enabled=>{orbit.enabled=enabled},schedule,measurement):undefined
    if(ruler)cleanups.push(ruler.dispose)
    onReady(positions.count/3,reset,ruler)
  } catch(error){dispose();throw error}
}
