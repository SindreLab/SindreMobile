import type { ModelPoint } from './geometry'
import { binaryFacetCount, checkSTLBudget } from './portable-stl.ts'

export type MiniModel = { count:number; data:Float32Array; source:DataView; center:number[]; radius:number }
export type MiniView = { yaw:number; pitch:number; zoom:number }
export const initialView = ():MiniView => ({yaw:-.48,pitch:.37,zoom:1})

/** 将原坐标归一化后再上传 GPU，避免远离原点的扫描件丢失细节。不加载 three 或 DOM。 */
export function prepareMiniModel(bytes:ArrayBuffer, maxBytes=16*1024*1024): MiniModel {
  checkSTLBudget(bytes,maxBytes)
  const count=binaryFacetCount(bytes)
  if (!count) throw new Error('此三维预览需要完整、非空的二进制 STL。')
  const source=new DataView(bytes), lo=[Infinity,Infinity,Infinity], hi=[-Infinity,-Infinity,-Infinity]
  for (let i=0;i<count;i++) {
    const at=84+i*50+12
    for(let k=0;k<9;k++) {
      const x=source.getFloat32(at+k*4,true),axis=k%3
      if(!Number.isFinite(x)) throw new Error('模型包含无效坐标。')
      lo[axis]=Math.min(lo[axis],x);hi[axis]=Math.max(hi[axis],x)
    }
  }
  const center=hi.map((v,i)=>(v+lo[i])/2)
  const radius=Math.hypot(hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2])/2
  if(!radius)throw new Error('模型没有可显示的尺寸。')
  const data=new Float32Array(count*18)
  for(let i=0;i<count;i++) {
    const at=84+i*50+12,base=i*18
    for(let v=0;v<3;v++)for(let c=0;c<3;c++)
      data[base+v*6+c]=(source.getFloat32(at+(v*3+c)*4,true)-center[c])/radius
    const ux=data[base+6]-data[base],uy=data[base+7]-data[base+1],uz=data[base+8]-data[base+2]
    const vx=data[base+12]-data[base],vy=data[base+13]-data[base+1],vz=data[base+14]-data[base+2]
    const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx,len=Math.hypot(x,y,z)||1
    for(let v=0;v<3;v++){const k=base+v*6+3;data[k]=x/len;data[k+1]=y/len;data[k+2]=z/len}
  }
  return {count,data,source,center,radius}
}

/** 与 GPU 使用同一组旋转/缩放参数；以逻辑像素而非 DPR 缩放后的像素拾取。 */
export function miniCamera(v:MiniView,w:number,h:number) {
  const scale=Math.min(w,h)*.9*v.zoom
  return {cy:Math.cos(v.yaw),sy:Math.sin(v.yaw),cp:Math.cos(v.pitch),sp:Math.sin(v.pitch),sx:scale/w,syScreen:scale/h}
}

/** 只在测距点按时寻找最靠前的三角形；不在拖动/绘帧过程中遍历几何。返回原 STL 坐标。 */
export function pickMiniSurface(model:MiniModel,v:MiniView,w:number,h:number,x:number,y:number):ModelPoint|null {
  if(w<=0||h<=0||x<0||x>w||y<0||y>h)return null
  const {cy,sy,cp,sp,sx,syScreen}=miniCamera(v,w,h)
  const tx=(x*2/w-1)/sx,ty=(1-y*2/h)/syScreen
  const d=model.data, projected=new Float64Array(9)
  let nearest=-Infinity,best=-1,uBest=0,vBest=0
  for(let f=0;f<model.count;f++) {
    for(let j=0;j<3;j++) {
      const k=f*18+j*6, m=j*3, z=-sy*d[k]+cy*d[k+2]
      projected[m]=cy*d[k]+sy*d[k+2];projected[m+1]=cp*d[k+1]-sp*z;projected[m+2]=sp*d[k+1]+cp*z
    }
    const ax=projected[0],ay=projected[1],bx=projected[3]-ax,by=projected[4]-ay,cx=projected[6]-ax,cy2=projected[7]-ay
    if(tx<Math.min(ax,projected[3],projected[6])||tx>Math.max(ax,projected[3],projected[6])||
       ty<Math.min(ay,projected[4],projected[7])||ty>Math.max(ay,projected[4],projected[7]))continue
    const det=bx*cy2-by*cx
    if(Math.abs(det)<1e-14)continue
    const u=((tx-ax)*cy2-(ty-ay)*cx)/det,t=(bx*(ty-ay)-by*(tx-ax))/det
    if(u<-.0000001||t<-.0000001||u+t>1.0000001)continue
    const z=projected[2]+u*(projected[5]-projected[2])+t*(projected[8]-projected[2])
    if(z>nearest){nearest=z;best=f;uBest=u;vBest=t}
  }
  if(best<0)return null
  const base=84+best*50+12,p:[number,number,number]=[0,0,0]
  for(let a=0;a<3;a++) {
    const first=model.source.getFloat32(base+a*4,true)
    p[a]=first+uBest*(model.source.getFloat32(base+12+a*4,true)-first)+vBest*(model.source.getFloat32(base+24+a*4,true)-first)
  }
  return p
}
