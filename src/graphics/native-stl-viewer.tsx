import { useCallback, useEffect, useRef, useState, type JSXElementConstructor } from 'react'
import { StyleSheet, Text, useColorScheme, View, type GestureResponderEvent, type ViewProps } from 'react-native'
import { Action } from '../ui/index.native'
import palette from '../theme/native-tokens.json'
import { previewHeight, type ModelPoint, type ModelProps } from './geometry'
import { initialView, pickMiniSurface, prepareMiniModel, type MiniModel } from './mini-model'
import { miniRenderer } from './mini-render'

type PresentContext = WebGLRenderingContext & { endFrameEXP: () => void }
type SurfaceComponent<T extends PresentContext> = JSXElementConstructor<Pick<ViewProps, 'style'> & { onContextCreate: (gl: T) => void }>
export type NativeSTLSourceOptions = {
  /** 可选：宿主读取自己允许的 URI。遵守 maxBytes，监听 signal；默认绝不读取网络或本机路径。 */
  readSource?: (source: string, options: { maxBytes: number; signal: AbortSignal }) => Promise<ArrayBuffer>
}
type State = {src: ModelProps['src']; limit: number; model?: MiniModel; error?: string}
const localMessage = (e:unknown,fallback:string) => e instanceof Error && /^(模型|文件|请提供|当前|三维|此三维|STL (超过|字节预算))/.test(e.message) ? e.message : fallback

/**
 * 为 Expo GLView 等可呈现 WebGL 帧的宿主提供现成二进制 STL 查看器。
 * 在组件外创建一次并交给 NativeGraphicsProvider 的 three，不加载可选的原生依赖。
 */
export function createNativeSTLViewer<GL extends PresentContext>(GLView:SurfaceComponent<GL>, options:NativeSTLSourceOptions={}) {
  function Preview(props:ModelProps) {
    const {src,maxBytes=16*1024*1024}=props
    const [state,setState]=useState<State|null>(null),[retry,setRetry]=useState(0)
    const dark=useColorScheme()==='dark',colors=palette[dark?'dark':'light']
    useEffect(()=>{
      const stop=new AbortController()
      setState(null)
      void (async()=>{
        if(!Number.isSafeInteger(maxBytes)||maxBytes<=0)throw new Error('文件大小限制无效。')
        let bytes:ArrayBuffer
        if(src instanceof ArrayBuffer) bytes=src
        else{
          if(!src||!options.readSource)throw new Error('请提供已读取的 STL 字节，或为宿主配置文件读取方法。')
          try{bytes=await options.readSource(src,{maxBytes,signal:stop.signal})}
          catch{throw new Error('文件读取失败，请重新选择或检查访问权限。')}
        }
        if(stop.signal.aborted)return
        if(!(bytes instanceof ArrayBuffer))throw new Error('文件读取未返回二进制内容。')
        const model=prepareMiniModel(bytes,maxBytes)
        setState({src,limit:maxBytes,model})
      })().catch((e:unknown)=>{if(!stop.signal.aborted)setState({src,limit:maxBytes,error:localMessage(e,'模型格式不受支持。')})})
      return ()=>stop.abort()
    },[src,maxBytes,retry])
    const current=state?.src===src&&state.limit===maxBytes?state:undefined
    if(!current?.model)return <View style={[styles.status,{backgroundColor:colors.field}]}>
      <Text accessibilityLiveRegion="polite" style={{color:colors.muted}}>{current?.error||'正在读取三维模型…'}</Text>
      {current?.error&&<Action secondary onPress={()=>setRetry(v=>v+1)}>重试</Action>}
    </View>
    return <Surface {...props} model={current.model} dark={dark}/>
  }
  function Surface({model,dark,label='三维模型',height,measure=false,modelUnit='模型单位',onMeasure}:ModelProps&{model:MiniModel;dark:boolean}) {
    const colors=palette[dark?'dark':'light'],[gl,setGL]=useState<GL|null>(null),[gen,setGen]=useState(0)
    const [size,setSize]=useState({w:0,h:0}),[ready,setReady]=useState(false),[error,setError]=useState('')
    const [measureMode,setMeasureMode]=useState(false),[note,setNote]=useState('')
    const pose=useRef(initialView()),marks=useRef<ModelPoint[]>([]),darkRef=useRef(dark)
    const drag=useRef<{x:number;y:number;span:number;travel:number;pinch:boolean}|null>(null)
    const render=useRef<() => void>(()=>{})
    darkRef.current=dark
    const reset=()=>{pose.current=initialView();render.current()}
    const ctxReady=useCallback((context:GL)=>setGL(context),[])
    useEffect(()=>{
      if(gl)return
      const timeout=setTimeout(()=>setError('当前设备未提供可用的三维图形上下文。'),5000)
      return ()=>clearTimeout(timeout)
    },[gl,gen])
    useEffect(()=>{
      setError('');setReady(false)
      if(!gl||!size.w||!size.h)return
      let disposed=false,frame:number|undefined,engine:ReturnType<typeof miniRenderer>|undefined
      const draw=()=>{if(disposed||!engine)return
        try{
          engine.draw(pose.current,size.w,size.h,marks.current,darkRef.current,Math.max(1,gl.drawingBufferHeight/size.h))
          gl.flush();gl.endFrameEXP();return true
        }catch(e){render.current=()=>{};setReady(false);setNote('');setError(localMessage(e,'三维绘制中断，可重试或切回二维。'));return false}
      }
      try{
        engine=miniRenderer(gl,model)
        const ok=draw();setReady(!!ok)
        if(ok)render.current=()=>{if(disposed||frame!==undefined)return;frame=requestAnimationFrame(()=>{frame=undefined;draw()})}
      }catch(e){setError(localMessage(e,'三维初始化失败，可切回二维。'))}
      return ()=>{disposed=true;render.current=()=>{};if(frame!==undefined)cancelAnimationFrame(frame);try{engine?.dispose()}catch{/* 上下文可能已经销毁。 */}}
    },[gl,model,size.w,size.h])
    useEffect(()=>{render.current()},[dark])
    useEffect(()=>{if(!measure){setMeasureMode(false);marks.current=[];setNote('');render.current()}},[measure])
    const start=(e:GestureResponderEvent)=>{
      const ts=e.nativeEvent.touches,p=ts[0];if(!ready||!p)return
      drag.current={x:p.locationX,y:p.locationY,span:ts[1]?Math.hypot(p.pageX-ts[1].pageX,p.pageY-ts[1].pageY):0,travel:0,pinch:ts.length>1}
    }
    const move=(e:GestureResponderEvent)=>{
      const g=drag.current,ts=e.nativeEvent.touches,p=ts[0];if(!ready||!g||!p)return
      const dx=p.locationX-g.x,dy=p.locationY-g.y;g.x=p.locationX;g.y=p.locationY;g.travel+=Math.hypot(dx,dy)
      if(ts[1]){g.pinch=true;const span=Math.hypot(p.pageX-ts[1].pageX,p.pageY-ts[1].pageY)
        if(!measureMode&&g.span&&span)pose.current.zoom=Math.max(.25,Math.min(16,pose.current.zoom*span/g.span));g.span=span
      }else if(!measureMode&&!g.pinch){pose.current.yaw+=dx*.013;pose.current.pitch=Math.max(-1.55,Math.min(1.55,pose.current.pitch+dy*.013))}
      if(!measureMode)render.current()
    }
    const end=(e:GestureResponderEvent)=>{
      const g=drag.current;drag.current=null
      if(!ready||!g||g.pinch||g.travel>7||!measureMode)return
      const p=pickMiniSurface(model,pose.current,size.w,size.h,e.nativeEvent.locationX,e.nativeEvent.locationY)
      if(!p){setNote('此处没有模型表面。');return}
      if(marks.current.length!==1){marks.current=[p];setNote('已选起点，请点选终点。')}
      else{const from=marks.current[0],distance=Math.hypot(p[0]-from[0],p[1]-from[1],p[2]-from[2])
        marks.current=[from,p];setNote('直线距离 '+distance.toFixed(2)+' '+modelUnit);onMeasure?.({from,to:p,distance})}
      render.current()
    }
    return <View><View style={[styles.frame,{height:previewHeight(height),backgroundColor:colors.field}]}
      onLayout={({nativeEvent:{layout}})=>setSize(prev=>prev.w===layout.width&&prev.h===layout.height?prev:{w:layout.width,h:layout.height})}>
      <GLView key={gen} style={StyleSheet.absoluteFill} onContextCreate={ctxReady}/>
      <View style={StyleSheet.absoluteFill} accessible accessibilityLabel={label} accessibilityRole="image"
        onStartShouldSetResponder={()=>ready} onMoveShouldSetResponder={()=>ready}
        onResponderGrant={start} onResponderMove={move} onResponderRelease={end}
        onResponderTerminationRequest={()=>true} onResponderTerminate={()=>{drag.current=null}}/>
    </View><Text accessibilityLiveRegion="polite" style={[styles.caption,{color:colors.muted}]}>{error||note||(ready?model.count+' 个三角面 · 拖动旋转，双指缩放':'正在准备三维画布…')}</Text>
      <View style={styles.controls}>
        {error?<Action secondary onPress={()=>{setError('');setNote('');setGL(null);setGen(v=>v+1)}}>重试</Action>:ready&&<Action secondary onPress={reset}>复位视角</Action>}
        {ready&&measure&&<Action secondary onPress={()=>{setMeasureMode(!measureMode);marks.current=[];setNote(measureMode?'':'请点选模型表面的起点。');render.current()}}>{measureMode?'返回旋转':'测距'}</Action>}
      </View></View>
  }
  return Preview
}
const styles=StyleSheet.create({frame:{width:'100%',minWidth:0,borderRadius:10,overflow:'hidden'},
  controls:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:8},caption:{fontSize:13,lineHeight:20,marginVertical:6},status:{padding:12,borderRadius:10}})
