type Size={width:number;height:number}
type Detection={boundingBox:{originX:number;originY:number;width:number;height:number}}
type XY={x:number;y:number}
const finite=Number.isFinite
/** 所有坐标以原生 SDK 实际解码尺寸为基准；没有分辨率时不猜测检测框的位置。 */
export function projectOverlay(view:{w:number;h:number},source:Size|undefined,landmarks:XY[],detections:Detection[],fit:'cover'|'contain'|'stretch',mirror:boolean,score:number|null){
  const marks:XY[]=[],boxes:{x:number;y:number;w:number;h:number}[]=[]
  const {w,h}=view
  if(!finite(w)||!finite(h)||w<=0||h<=0)return {marks,boxes,score}
  const valid=!!source&&finite(source.width)&&source.width>0&&finite(source.height)&&source.height>0
  const iw=valid?source!.width:w,ih=valid?source!.height:h
  const factor=fit==='cover'?Math.max(w/iw,h/ih):Math.min(w/iw,h/ih)
  const rw=fit==='stretch'?w:iw*factor,rh=fit==='stretch'?h:ih*factor
  const map=(x:number,y:number)=>({x:(w-rw)/2+(mirror?1-x:x)*rw,y:(h-rh)/2+y*rh})
  const stride=Math.max(1,Math.ceil(landmarks.length/160))
  for(let i=0;i<landmarks.length;i+=stride){
    const p=landmarks[i]; if(!finite(p.x)||!finite(p.y)||p.x<0||p.x>1||p.y<0||p.y>1)continue
    const a=map(p.x,p.y); if(a.x>=0&&a.x<=w&&a.y>=0&&a.y<=h)marks.push(a)
  }
  if(valid)for(const d of detections.slice(0,24)){
    const b=d.boundingBox;if(!b||![b.originX,b.originY,b.width,b.height].every(finite)||b.width<=0||b.height<=0)continue
    const a=map(b.originX/iw,b.originY/ih),z=map((b.originX+b.width)/iw,(b.originY+b.height)/ih)
    const left=Math.max(0,Math.min(w,Math.min(a.x,z.x))),right=Math.max(0,Math.min(w,Math.max(a.x,z.x)))
    const top=Math.max(0,Math.min(h,a.y)),bottom=Math.max(0,Math.min(h,z.y))
    if(right>left&&bottom>top)boxes.push({x:left,y:top,w:right-left,h:bottom-top})
  }
  return {marks,boxes,score}
}
