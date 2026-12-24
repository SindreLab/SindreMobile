import { useEffect, useId, useRef, useState } from 'react'
import { previewHeight, type ModelProps } from './geometry'
import type { RulerControls, RulerState } from './stl-ruler'
import '../theme/tokens.css'
import './preview.css'

type State={kind:'loading'}|{kind:'ready';count:number}|{kind:'error';message:string}
/** STL 模型查看，无需初始化场景。拖动/触摸或键盘均可操作；不支持 WebGL2 时保持页面可用。 */
export function ThreeViewer({src,label='三维模型',height,maxBytes,measure=false,modelUnit='模型单位',onMeasure}:ModelProps) {
  const host=useRef<HTMLDivElement>(null), resetView=useRef<(()=>void)|null>(null), help=useId()
  const activeRuler=useRef<RulerControls|null>(null), callback=useRef(onMeasure)
  callback.current=onMeasure
  const [picking,setPicking]=useState(false),[rulerState,setRulerState]=useState<RulerState>({count:0,missed:false,result:null})
  const [retry,setRetry]=useState(0),[state,setState]=useState<State>({kind:'loading'})
  useEffect(()=>{
    const ctrl=new AbortController(),node=host.current
    resetView.current=null;activeRuler.current=null;setPicking(false);setRulerState({count:0,missed:false,result:null});setState({kind:'loading'})
    const showError=(message:string)=>{if(!ctrl.signal.aborted)setState({kind:'error',message})}
    async function load(){
      try{
        const {displaySTL}=await import('./render-stl')
        if(ctrl.signal.aborted||!node)return
        await displaySTL(node,{src,label,maxBytes},ctrl.signal,help,
          (count,reset,ruler)=>{resetView.current=reset;activeRuler.current=ruler??null;setState({kind:'ready',count})},
          ()=>{resetView.current=null;activeRuler.current=null;showError('图形上下文已中断。')},
          measure?report=>{if(ctrl.signal.aborted)return;setRulerState(report);if(report.result&&!report.missed)callback.current?.(report.result)}:undefined)
      }catch(error){
        // 不把带地址、堆栈或外部引擎内部信息的异常显示给用户。
        const msg=error instanceof Error?error.message:''
        showError(/^(模型|文件大小|不支持或损坏|请使用|无法读取模型)/.test(msg)
          ?msg:'无法显示模型，请检查 STL 文件及 WebGL 2 支持。')
      }
    }
    void load()
    return()=>{ctrl.abort();resetView.current=null}
  },[src,label,maxBytes,help,retry,measure])
  return <div className="sm-model-view"><div className="sm-model-stage" ref={host} style={{height:previewHeight(height)}}/>
    <div className="sm-model-footer"><div id={help} className="sm-model-status" role="status">
      {state.kind==='loading'?'正在加载模型…':state.kind==='ready'
        ?<>{state.count} 个三角面 · 拖动旋转，双指缩放<span className="sm-graphics-reader">。键盘方向键旋转，加减号缩放，Home 复位。</span></>
        :<>{state.message} <button className="sm-model-retry" type="button" onClick={()=>setRetry(v=>v+1)}>重试</button></>}
    </div>{state.kind==='ready' && <button type="button" className="sm-model-retry" aria-label="复位视角" onClick={()=>resetView.current?.()}>复位</button>}</div>
    {measure && state.kind==='ready' && <div className="sm-mark-tools">
      <button type="button" className="sm-model-retry" aria-pressed={picking}
        onClick={()=>{activeRuler.current?.enable(!picking);setPicking(!picking)}}>{picking?'返回旋转':'表面测距'}</button>
      {rulerState.count>0&&<button type="button" className="sm-mark-button" onClick={()=>activeRuler.current?.clear()}>清除测量</button>}
      <div role="status" className="sm-model-status">{rulerState.missed?'未命中模型表面。':
        rulerState.result?'直线距离：'+Number(rulerState.result.distance.toFixed(3))+' '+modelUnit:
        picking?rulerState.count?'点选模型表面的终点':'点选模型表面的起点，或回车选取视图中心':''}</div>
    </div>}</div>
}
