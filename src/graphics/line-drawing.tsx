import { useEffect, useId, useMemo, useState } from 'react'
import { Canvas, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { fitPaths, previewHeight, type DrawingProps, type FittedPaths } from './geometry'
import '../theme/tokens.css'
import './preview.css'

type Surface = { width:number; height:number; getContext(type:'2d'): CanvasRenderingContext2D | null }

function MiniDrawing({ drawing, label, height }: {drawing:FittedPaths; label:string; height:number}) {
  const id = 'sm-draw-' + useId().replace(/[^a-zA-Z0-9_-]/g,'')
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    let active=true
    let timer: ReturnType<typeof setTimeout> | undefined
    setFailed(false)
    const paint = (attempt:number) => {
      if (!active) return
      try {
        Taro.createSelectorQuery().select('#'+id).fields({node:true,size:true}, result=>{
          if (!active) return
          try {
            const {node,width,height:cssHeight} = (result || {}) as {node?:Surface;width?:number;height?:number}
            if (!node || !width || !cssHeight) {
              if (attempt<2) timer=setTimeout(()=>paint(attempt+1),50)
              else setFailed(true)
              return
            }
            const dpr=Math.max(1,Math.min(Number(Taro.getWindowInfo().pixelRatio)||1,3))
            node.width=Math.round(width*dpr);node.height=Math.round(cssHeight*dpr)
            const ctx=node.getContext('2d')
            if (!ctx) {setFailed(true); return}
            const span=Math.min(width/Math.max(drawing.width,0.015),cssHeight/Math.max(drawing.height,0.015))*0.85
            ctx.scale(dpr,dpr);ctx.translate(width/2,cssHeight/2)
            // 与 H5 同一条线、相同比例；微信原生 Canvas 不读取 DOM 样式。
            ctx.strokeStyle='#56789d';ctx.lineWidth=2;ctx.lineCap='round';ctx.lineJoin='round'
            for(const {points,closed} of drawing.strokes) {
              ctx.beginPath()
              points.forEach(([x,y],i)=>i?ctx.lineTo(x*span,y*span):ctx.moveTo(x*span,y*span))
              if(closed)ctx.closePath()
              ctx.stroke()
            }
          } catch {setFailed(true)}
        }).exec()
      } catch {if(active)setFailed(true)}
    }
    const repaint=()=>{clearTimeout(timer);paint(0)}
    Taro.nextTick(repaint)
    Taro.onWindowResize?.(repaint)
    return ()=>{active=false;clearTimeout(timer);Taro.offWindowResize?.(repaint)}
  },[id,drawing,height])
  if(failed)return <View className="sm-graphic-message"><Text>当前设备无法绘制轮廓。</Text></View>
  return <Canvas type="2d" id={id} canvasId={id} className="sm-graphic-canvas" style={{height}} ariaLabel={label}/>
}

/** 仅显示轮廓。H5 用 SVG，微信用节点 Canvas 2D；所有曲线使用同一次等比例变换。 */
export function LineDrawing({paths,label='二维轮廓',height:requested}: DrawingProps) {
  const drawing=useMemo(()=>{try{return fitPaths(paths)}catch{return 'invalid' as const}},[paths])
  const height=previewHeight(requested)
  if(!drawing || drawing==='invalid')return <View className="sm-graphic-message"><Text>{drawing==='invalid'?'轮廓坐标无效。':'暂无可显示的轮廓。'}</Text></View>
  if(process.env.TARO_ENV==='h5') {
    const w=Math.max(drawing.width,0.015)/0.85,h=Math.max(drawing.height,0.015)/0.85
    return <svg className="sm-graphic-canvas" style={{height}} role="img" aria-label={label}
      viewBox={[-w/2,-h/2,w,h].join(' ')} preserveAspectRatio="xMidYMid meet">
      {drawing.strokes.map(({points,closed},i)=><path key={i}
        d={points.map(([x,y],i)=>(i?'L':'M')+x+' '+y).join(' ')+(closed?' Z':'')}
        fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>)}
    </svg>
  }
  if(process.env.TARO_ENV==='weapp')return <MiniDrawing drawing={drawing} height={height} label={label}/>
  return <View className="sm-graphic-message"><Text>当前平台尚未接入二维轮廓预览。</Text></View>
}
