/** 一条有序二维折线；坐标为笛卡尔坐标，y 向上，单位由调用方决定。 */
export type Outline = { points: ReadonlyArray<readonly [number, number]>; closed?: boolean }
export type DrawingProps = { paths: readonly Outline[]; label?: string; height?: number }
export type ModelPoint = readonly [number,number,number]
export type ModelMeasurement = {from:ModelPoint;to:ModelPoint;distance:number}
export type ModelProps = {
  /** 相对地址、HTTPS 地址或调用方已有的 STL 文件内容。不会上传。 */
  src: string | ArrayBuffer
  label?: string
  height?: number
  /** 单个输入的内存预算，默认 16 MiB，可按宿主内存调整。 */
  maxBytes?: number
  /** 开启支持此能力的渲染后端的表面两点直线测量；默认仍是纯查看。 */
  measure?: boolean
  /** STL 不自带单位。仅用来标注原始单位，不缩放数据。 */
  modelUnit?: string
  onMeasure?: (measurement:ModelMeasurement)=>void
}
export function previewHeight(value?: number) {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : 248
}

/** 忽略空折线；非有限坐标属于数据错误。保持长宽比，不拉伸或裁掉轮廓。 */
export function fitPaths(paths: readonly Outline[]) {
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity
  let segments = 0
  for (const path of paths) {
    if (!Array.isArray(path.points)) throw new Error('无效轮廓')
    if (path.points.length < 2) continue
    for (const point of path.points) {
      if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) throw new Error('无效坐标')
      const [x,y] = point
      left = Math.min(left,x); right = Math.max(right,x); bottom = Math.min(bottom,y); top = Math.max(top,y)
    }
    segments += path.points.length - 1
  }
  if (!segments) return null
  const scale = Math.max(right-left,top-bottom)
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('轮廓没有尺寸')
  // 所有点先变换到小范围坐标，兼容负坐标、较大的模型偏移和极薄轮廓。
  const width = (right-left)/scale, height=(top-bottom)/scale
  const strokes = paths.filter(p=>p.points.length>=2).map(p=>({
    points:p.points.map(([x,y])=>[(x-left)/scale - width/2,(top-y)/scale - height/2] as const), closed:!!p.closed,
  }))
  return {strokes, width, height}
}
export type FittedPaths = NonNullable<ReturnType<typeof fitPaths>>

/** SVG 共用的视口和路径文本：原生与 H5 保持同一留边、视角和连线方向。 */
export function getSvgOutline(drawing: FittedPaths) {
  const width = Math.max(drawing.width, .015) / .85, height = Math.max(drawing.height, .015) / .85
  return {
    width,
    height,
    viewBox: [-width / 2, -height / 2, width, height].join(' '),
    paths: drawing.strokes.map(({ points, closed }) =>
      points.map(([x, y], i) => (i ? 'L' : 'M') + x + ' ' + y).join(' ') + (closed ? ' Z' : '')),
  }
}

export type GraphicsSupport='available'|'conditional'|'unsupported'
export type GraphicsCapabilities={imageAnnotation:GraphicsSupport;outline:GraphicsSupport;modelPreview:GraphicsSupport;surfaceMeasure:GraphicsSupport;stlEdit:GraphicsSupport}
