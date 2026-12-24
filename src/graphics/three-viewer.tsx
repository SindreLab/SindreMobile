import { useEffect, useId, useRef, useState } from 'react'
import { Button, Canvas, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { previewHeight, type ModelPoint, type ModelProps } from './geometry'
import { initialView, pickMiniSurface, prepareMiniModel, type MiniModel } from './mini-model'
import { miniRenderer } from './mini-render'
import { miniSTLSource } from './mini-source'
import '../theme/tokens.css'
import './preview.css'

type Surface={width:number;height:number;getContext:(kind:'webgl',options?:WebGLContextAttributes)=>WebGLRenderingContext|null;
  requestAnimationFrame?:(cb:()=>void)=>number;cancelAnimationFrame?:(id:number)=>void}
type Finger={x:number;y:number}
type Stage={node:Surface;model:MiniModel;renderer:ReturnType<typeof miniRenderer>;width:number;height:number;dpr:number;frame:number|null}

function MiniViewer({src,label='三维模型',height:requested,maxBytes=16*1024*1024,measure=false,modelUnit='模型单位',onMeasure}:ModelProps) {
  const id='sm-stl-'+useId().replace(/[^a-zA-Z0-9_-]/g,''),height=previewHeight(requested)
  const stage=useRef<Stage|null>(null),view=useRef(initialView()),marks=useRef<ModelPoint[]>([])
  const gesture=useRef<{x:number;y:number;span:number;travel:number}|null>(null)
  const dark=useRef(false),picking=useRef(false),callback=useRef(onMeasure)
  callback.current=onMeasure
  const [status,setStatus]=useState('正在准备三维预览…'),[ready,setReady]=useState(false),[canRetry,setCanRetry]=useState(false),[retry,setRetry]=useState(0)
  const [mode,setMode]=useState(false),[note,setNote]=useState('')
  function redraw(){
    const s=stage.current
    if(!s||s.frame!==null)return
    const draw=()=>{s.frame=null;if(s!==stage.current)return
      try{s.renderer.draw(view.current,s.width,s.height,marks.current,dark.current,s.dpr)}
      catch{setReady(false);setCanRetry(true);setNote('');setStatus('三维绘制已中断，请重试。')}
    }
    if(s.node.requestAnimationFrame)s.frame=s.node.requestAnimationFrame(draw);else draw()
  }
  useEffect(()=>{
    let active=true,timer:ReturnType<typeof setTimeout>|undefined
    const stop=()=>{const s=stage.current;stage.current=null
      if(s){if(s.frame!==null)s.node.cancelAnimationFrame?.(s.frame);s.renderer.dispose()}}
    const failed=(m:string)=>{if(active){stop();setReady(false);setCanRetry(true);setNote('');setStatus(m)}}
    view.current=initialView();gesture.current=null;marks.current=[];picking.current=false;setMode(false);setNote('')
    setReady(false);setCanRetry(false);setStatus('正在准备三维预览…')
    const source=miniSTLSource(src,maxBytes)
    let model:MiniModel|undefined
    const locate=(attempt=0)=>{
      if(!active||!model)return
      try{Taro.createSelectorQuery().select('#'+id).fields({node:true,size:true},res=>{
        if(!active||!model)return
        try{
          const {node,width,height:h}=(res||{}) as {node?:Surface;width?:number;height?:number}
          if(!node||!width||!h){if(attempt<3)timer=setTimeout(()=>locate(attempt+1),45);else failed('当前设备未提供可用的三维画布。');return}
          const dpr=Math.max(1,Math.min(2,Number(Taro.getWindowInfo().pixelRatio)||1))
          const W=Math.max(1,Math.round(width*dpr)),H=Math.max(1,Math.round(h*dpr))
          if(node.width!==W)node.width=W;if(node.height!==H)node.height=H
          if(!stage.current||stage.current.node!==node){
            stop();const gl=node.getContext('webgl',{antialias:true,alpha:false,depth:true})
            if(!gl)throw new Error('当前微信设备不支持 WebGL 三维预览。')
            stage.current={node,model,renderer:miniRenderer(gl,model),width,height:h,dpr,frame:null}
          }else{stage.current.width=width;stage.current.height=h;stage.current.dpr=dpr}
          const s=stage.current;s.renderer.draw(view.current,width,h,marks.current,dark.current,dpr)
          setReady(true);setCanRetry(false);setStatus(model.count+' 个三角面 · 拖动旋转，双指缩放')
        }catch(e){failed(e instanceof Error&&/^(当前|三维)/.test(e.message)?e.message:'三维预览不可用，可切回二维。')}
      }).exec()}catch{failed('当前微信环境无法创建三维画布。')}
    }
    const resize=()=>locate()
    const theme=(r:{theme:string})=>{dark.current=r.theme==='dark';redraw()}
    try{dark.current=Taro.getAppBaseInfo().theme==='dark'}catch{dark.current=false}
    Taro.onWindowResize?.(resize);Taro.onThemeChange?.(theme)
    source.result.then(bytes=>{
      if(!active)return
      model=prepareMiniModel(bytes,maxBytes);Taro.nextTick(()=>locate())
    }).catch((e:unknown)=>{if(active)failed(e instanceof Error&&/^(此三维|文件|模型|请提供|只支持|无法读取|无法下载)/.test(e.message)?e.message:'无法读取模型，请检查文件或配置的下载域名。')})
    return ()=>{active=false;source.cancel();clearTimeout(timer);Taro.offWindowResize?.(resize);Taro.offThemeChange?.(theme);stop()}
  },[src,maxBytes,id,height,retry])
  useEffect(()=>{if(!measure){picking.current=false;setMode(false);marks.current=[];setNote('');redraw()}},[measure])
  function start(ts:readonly Finger[]){
    if(!ready||!ts.length)return
    const p=ts[0];gesture.current={x:p.x,y:p.y,span:ts[1]?Math.hypot(p.x-ts[1].x,p.y-ts[1].y):0,travel:ts.length>1?99:0}
  }
  function move(ts:readonly Finger[]){
    const g=gesture.current;if(!g||!ts.length||!ready)return
    const p=ts[0],dx=p.x-g.x,dy=p.y-g.y
    g.x=p.x;g.y=p.y;g.travel+=Math.hypot(dx,dy)
    if(picking.current)return
    if(ts[1]){const span=Math.hypot(p.x-ts[1].x,p.y-ts[1].y)
      if(span&&g.span)view.current.zoom=Math.min(16,Math.max(.25,view.current.zoom*span/g.span));g.span=span
    }else if(!g.span){view.current.yaw+=dx*.013;view.current.pitch=Math.max(-1.55,Math.min(1.55,view.current.pitch+dy*.013))}
    redraw()
  }
  function end(ts:readonly Finger[]){
    const g=gesture.current;gesture.current=null;const s=stage.current
    if(!s||!g||!picking.current||g.travel>7||!ts.length)return
    const p=pickMiniSurface(s.model,view.current,s.width,s.height,ts[0].x,ts[0].y)
    if(!p){setNote('此处没有模型表面。');return}
    if(marks.current.length!==1){marks.current=[p];setNote('已选起点，请点选终点。')}
    else{const from=marks.current[0],distance=Math.hypot(p[0]-from[0],p[1]-from[1],p[2]-from[2])
      marks.current=[from,p];setNote('直线距离 '+distance.toFixed(2)+' '+modelUnit);callback.current?.({from,to:p,distance})}
    redraw()
  }
  return <View className="sm-model-view"><Canvas key={retry} type="webgl" canvasId={id} id={id} className="sm-graphic-canvas"
    ariaLabel={label} style={{height}} disableScroll onTouchStart={e=>start(e.touches)} onTouchMove={e=>move(e.touches)}
    onTouchEnd={e=>end(e.changedTouches)} onTouchCancel={()=>{gesture.current=null}}/>
    <View className="sm-model-footer"><Text className="sm-model-status">{note||status}</Text>
      {(ready||canRetry)&&<Button size="mini" className="sm-model-retry" onClick={()=>{if(!ready){setRetry(v=>v+1);return}view.current=initialView();redraw()}}>{ready?'复位':'重试'}</Button>}
      {ready&&measure&&<Button size="mini" className="sm-model-retry" onClick={()=>{
        picking.current=!picking.current;setMode(picking.current);marks.current=[];setNote(picking.current?'请点选模型表面的起点。':'');redraw()
      }}>{mode?'返回旋转':'测距'}</Button>}
    </View></View>
}

/** H5 使用独立 ThreeViewer；微信依赖节点 WebGL 1，其他平台显式降级。 */
export function ThreeViewer(props:ModelProps) {
  if(process.env.TARO_ENV==='weapp')return <MiniViewer {...props}/>
  return <View className="sm-graphic-message"><Text>当前平台尚未接入三维预览。</Text></View>
}
