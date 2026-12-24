import { useId, useRef, useState, type KeyboardEvent } from 'react'
import type { ImageAnnotatorProps, ImagePoint } from './annotation'
import { useImageMarks } from './use-image-marks'
import { previewHeight } from './geometry'
import '../theme/tokens.css'
import './preview.css'

type Size = { width: number; height: number }
/** 已解码且尺寸明确后才允许输入。每个图像源有独立历史，未保存的结果由业务通过 onChange 接收。 */
function Editor({ size, ...props }: ImageAnnotatorProps & { size: Size }) {
  const svg = useRef<SVGSVGElement>(null), help = useId()
  const { width, height } = size
  const {label} = props
  const {marks:visible,mode,start,pick,skipped,hint,reading,canUndo,canRedo,setMode,cancel,undo,redo}=useImageMarks(props,width,height)
  const [cursor,setCursor]=useState<ImagePoint|null>(null)
  const dot=Math.max(.1,Math.min(width,height)/60)
  const keyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return
    const p = cursor ?? [(width-1)/2,(height-1)/2], step = event.shiftKey ? 10 : 1
    const offsets: Record<string, ImagePoint> = {ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}
    if (event.key==='Escape') {event.preventDefault();cancel();setCursor(null);return}
    if (event.key==='Enter' || event.key===' ') {event.preventDefault();setCursor(p as ImagePoint);pick(p as ImagePoint);return}
    if (Object.hasOwn(offsets,event.key)) {
      event.preventDefault()
      const [dx,dy]=offsets[event.key]
      setCursor([Math.min(width-1,Math.max(0,p[0]+dx)),Math.min(height-1,Math.max(0,p[1]+dy))])
    }
  }
  const marker = (p: ImagePoint, filled: boolean) =>
    <circle cx={p[0]} cy={p[1]} r={dot} className={filled?'sm-mark-point':'sm-mark-end'} vectorEffect="non-scaling-stroke"/>
  return <>
    <svg className="sm-mark-overlay" viewBox={'0 0 '+width+' '+height} preserveAspectRatio="xMidYMid meet"
      ref={svg} tabIndex={0} aria-label={(label??'图像')+'标注画布'} aria-describedby={help}
      onKeyDown={keyDown} onClick={event=>{
        const node=svg.current,matrix=node?.getScreenCTM()
        if (!node || !matrix) return
        const screen=node.createSVGPoint();screen.x=event.clientX;screen.y=event.clientY
        const p=screen.matrixTransform(matrix.inverse());setCursor(null);pick([p.x,p.y])
      }}>
      {visible.map((m,i)=><g key={i}>{m.kind==='point'?marker(m.at,true):<>
        <line className="sm-mark-line" x1={m.from[0]} y1={m.from[1]} x2={m.to[0]} y2={m.to[1]} vectorEffect="non-scaling-stroke"/>
        {marker(m.from,false)}{marker(m.to,false)}</>}</g>)}
      {start && marker(start,true)}
      {cursor && <g className="sm-mark-cross"><path className="sm-mark-crosshair" d={'M'+(cursor[0]-dot*2)+' '+cursor[1]+'h'+dot*4+'M'+cursor[0]+' '+(cursor[1]-dot*2)+'v'+dot*4} vectorEffect="non-scaling-stroke"/></g>}
    </svg>
    <div className="sm-mark-tools">
      <div className="sm-mark-modes" role="group" aria-label="标注工具">
        {(['distance','point'] as const).map(m=><button className="sm-mark-button" key={m} type="button" aria-pressed={mode===m}
          onClick={()=>setMode(m)}>{m==='point'?'标记点':'测距'}</button>)}
      </div>
      <div className="sm-mark-history">
        <button className="sm-mark-button" type="button" disabled={!canUndo} onClick={undo}>{start?'取消起点':'撤销'}</button>
        <button className="sm-mark-button" type="button" disabled={!canRedo} onClick={redo}>重做</button>
      </div>
    </div>
    <div className="sm-mark-readout" role="status"><span>{hint}</span>
      <strong className="sm-mark-value">{reading}</strong></div>
    {skipped>0 && <p className="sm-model-status">已略过 {skipped} 项不属于当前图像的无效标注。</p>}
    <span id={help} className="sm-graphics-reader">方向键移动一个原图像素，Shift 加速，回车放置，Escape 取消。</span>
  </>
}
function Source(props: ImageAnnotatorProps) {
  const [size,setSize]=useState<Size|null>(null),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0)
  const label=props.label??'参考图'
  return <section className="sm-mark-editor" aria-label={label+'标注工具'} style={{'--sm-mark-height':previewHeight(props.height)+'px'} as React.CSSProperties}>
    <div className="sm-mark-image">
      {!failed && !!props.src && <img className="sm-mark-bitmap" key={attempt} src={props.src} alt={label} draggable={false} referrerPolicy="no-referrer"
        onLoad={e=>{const {naturalWidth:width,naturalHeight:height}=e.currentTarget
          if(width>0&&height>0)setSize({width,height});else setFailed(true)}} onError={()=>setFailed(true)}/>}
      {!size && <div className="sm-mark-placeholder" role="status">{failed||!props.src?'无法读取图像。':'正在读取图像…'}
        {failed && <button className="sm-model-retry" type="button" onClick={()=>{setFailed(false);setAttempt(v=>v+1)}}>重试图像</button>}</div>}
    </div>
    {size && !failed && <Editor {...props} size={size}/>}
  </section>
}
/** H5 的两点图像测距和点标记。只记录原图像素，不修改原文件，也不上传。 */
export function ImageAnnotator(props: ImageAnnotatorProps) { return <Source key={props.src} {...props}/> }
