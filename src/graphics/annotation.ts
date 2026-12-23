/** 坐标以解码后的原图像素为单位，左上角为原点，y 向下，与屏幕缩放无关。 */
export type ImagePoint = readonly [x: number, y: number]
export type ImageMark =
  | { readonly kind: 'point'; readonly at: ImagePoint }
  | { readonly kind: 'distance'; readonly from: ImagePoint; readonly to: ImagePoint }
/** 两个像素轴的毫米间距。未标定时不要传；不会默认假定像素等于毫米。 */
export type PixelSpacing = number | readonly [x: number, y: number]
export interface ImageAnnotatorProps {
  src: string
  label?: string
  height?: number
  pixelSpacing?: PixelSpacing
  /** 载入图像时的标注；切换图像后重置历史。 */
  initialMarks?: readonly ImageMark[]
  onChange?: (marks: readonly ImageMark[]) => void
}

export function isImagePoint(p: unknown, width: number, height: number): p is ImagePoint {
  return Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
    && p[0] >= 0 && p[1] >= 0 && p[0] < width && p[1] < height
}
export function isImageMark(mark: ImageMark, width: number, height: number) {
  return mark?.kind === 'point' ? isImagePoint(mark.at, width, height)
    : mark?.kind === 'distance' && isImagePoint(mark.from, width, height) && isImagePoint(mark.to, width, height)
}
/** 像素坐标之间的直线距离。传入已知间距才输出毫米；显式无效间距报错。 */
export function getImageDistance(from: ImagePoint, to: ImagePoint, spacing?: PixelSpacing) {
  if (![...from, ...to].every(Number.isFinite)) throw new RangeError('图像坐标无效。')
  const scale = spacing === undefined ? [1, 1] : typeof spacing === 'number' ? [spacing, spacing] : spacing
  if (!Array.isArray(scale) || scale.length !== 2 || !scale.every(n => Number.isFinite(n) && n > 0)) {
    throw new RangeError('像素间距必须为正数。')
  }
  return { value: Math.hypot((to[0] - from[0]) * scale[0], (to[1] - from[1]) * scale[1]),
    unit: spacing === undefined ? 'px' as const : 'mm' as const }
}
/** 等比 contain 映射；x/y 和绘图区尺寸使用宿主逻辑像素。 */
export function fitImage(width:number,height:number,viewWidth:number,viewHeight:number) {
  if(![width,height,viewWidth,viewHeight].every(n=>Number.isFinite(n)&&n>0))return null
  const scale=Math.min(viewWidth/width,viewHeight/height)
  return {width,height,scale,left:(viewWidth-width*scale)/2,top:(viewHeight-height*scale)/2}
}
export type ImageViewport=NonNullable<ReturnType<typeof fitImage>>
export function imagePointAt(v:ImageViewport,x:number,y:number):ImagePoint|null {
  const p:ImagePoint=[(x-v.left)/v.scale,(y-v.top)/v.scale]
  return isImagePoint(p,v.width,v.height)?p:null
}
/** 计算平台 View 叠加位姿，不重新采样原图。旋转以线段中点为中心。 */
export function imageOverlays(v:ImageViewport,marks:readonly ImageMark[],start:ImagePoint|null) {
  type Glyph={kind:'dot'|'line';left:number;top:number;width:number;height:number;angle:number}
  const glyphs:Glyph[]=[]
  const xy=(p:ImagePoint):ImagePoint=>[v.left+p[0]*v.scale,v.top+p[1]*v.scale]
  const dot=(p:ImagePoint)=>{const [x,y]=xy(p);glyphs.push({kind:'dot',left:x-4,top:y-4,width:8,height:8,angle:0})}
  for(const m of marks){
    if(m.kind==='point'){dot(m.at);continue}
    const [ax,ay]=xy(m.from),[bx,by]=xy(m.to),d=Math.hypot(bx-ax,by-ay)
    glyphs.push({kind:'line',left:(ax+bx-d)/2,top:(ay+by)/2-1,width:d,height:2,angle:Math.atan2(by-ay,bx-ax)})
    dot(m.from);dot(m.to)
  }
  if(start)dot(start)
  return glyphs
}
