import { useEffect, useId, useRef, useState } from 'react'
import { Button, Image, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { fitImage, imageOverlays, imagePointAt, type ImageAnnotatorProps } from './annotation'
import { useImageMarks } from './use-image-marks'
import { previewHeight } from './geometry'
import '../theme/tokens.css'
import './preview.css'

type MiniTouch={clientX:number;clientY:number}
type TouchLists={touches?:readonly MiniTouch[];changedTouches?:readonly MiniTouch[]}
function MiniCanvas({props,size,sw,height,id}:{props:ImageAnnotatorProps;size:[number,number];sw:number;height:number;id:string}) {
  const editor=useImageMarks(props,...size),fit=fitImage(...size,sw,height)
  const origin=useRef<[number,number]|null>(null),live=useRef(true)
  const latest=useRef(editor.pick);latest.current=editor.pick
  useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
  const [warn,setWarn]=useState(false)
  return <>
    <View className="sm-mark-overlay" style={{height}} ariaLabel={(props.label??'图像')+'标注画布'}
      onTouchStart={e=>{const a=(e as TouchLists).touches;origin.current=a?.length===1?[a[0].clientX,a[0].clientY]:null}}
      onTouchCancel={()=>{origin.current=null}} onTouchEnd={e=>{
        const touch=e as TouchLists,p=touch.changedTouches?.[0],o=origin.current;origin.current=null
        if(!p||!o||touch.touches?.length||!fit||Math.hypot(p.clientX-o[0],p.clientY-o[1])>8)return
        const x=p.clientX,y=p.clientY
        Taro.createSelectorQuery().select('#'+id).boundingClientRect(raw=>{
          if(!live.current)return
          const r=Array.isArray(raw)?raw[0]:raw
          if(!r){setWarn(true);return}
          const v=fitImage(...size,r.width,r.height),point=v&&imagePointAt(v,x-r.left,y-r.top)
          if(point){setWarn(false);latest.current(point)}
        }).exec()
      }}>
      {fit && imageOverlays(fit,editor.marks,editor.start).map((g,i)=><View key={i} className={g.kind==='dot'?'sm-mark-native-dot':'sm-mark-native-line'} style={{left:g.left,top:g.top,width:g.width,height:g.height,transform:'rotate('+g.angle+'rad)'}}/>)}
    </View>
    <View className="sm-mark-tools"><View className="sm-mark-modes">
      {(['distance','point'] as const).map(m=><Button key={m} className={'sm-mark-button '+(m===editor.mode?'sm-mark-selected':'')} onClick={()=>editor.setMode(m)}>{m==='distance'?'测距':'标记点'}</Button>)}</View>
      <View className="sm-mark-history"><Button className="sm-mark-button" disabled={!editor.canUndo} onClick={editor.undo}>{editor.start?'取消起点':'撤销'}</Button>
        <Button className="sm-mark-button" disabled={!editor.canRedo} onClick={editor.redo}>重做</Button></View></View>
    <View className="sm-mark-readout"><Text>{warn?'无法确认画布位置，请重试。':editor.hint}</Text><Text className="sm-mark-value">{editor.reading}</Text></View>
  </>
}
function MiniSource(props:ImageAnnotatorProps) {
  const id='sm-img-'+useId().replace(/[^a-zA-Z0-9_-]/g,''),height=previewHeight(props.height)
  const [size,setSize]=useState<[number,number]|null>(null),[width,setWidth]=useState(0),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0)
  useEffect(()=>{
    let active=true
    const resize=()=>Taro.createSelectorQuery().select('#'+id).boundingClientRect(r=>{const rect=Array.isArray(r)?r[0]:r;if(active&&rect?.width)setWidth(rect.width)}).exec()
    Taro.nextTick(resize);Taro.onWindowResize?.(resize)
    return()=>{active=false;Taro.offWindowResize?.(resize)}
  },[id,size])
  return <View className="sm-mark-editor">
    <View id={id} className="sm-mark-image" style={{height}}>
      {!failed&&!!props.src&&<Image key={attempt} src={props.src} mode="aspectFit" className="sm-mark-bitmap" ariaLabel={props.label??'参考图'}
        onLoad={e=>{const w=Number(e.detail.width),h=Number(e.detail.height);if(w>0&&h>0)setSize([w,h]);else setFailed(true)}} onError={()=>setFailed(true)}/>}
      {!size && <View className="sm-mark-placeholder"><Text>{failed||!props.src?'无法读取图像。':'正在读取图像…'}</Text>
        {failed&&<Button className="sm-mark-button" onClick={()=>{setFailed(false);setAttempt(v=>v+1)}}>重试图像</Button>}</View>}
    </View>
    {size&&!failed&&<MiniCanvas props={props} size={size} sw={width} height={height} id={id}/>}
  </View>
}
/** 微信使用原生 Image 解码，点击实际显示区域后记录原图坐标。 */
export function ImageAnnotator(props:ImageAnnotatorProps) {
  return process.env.TARO_ENV==='weapp'?<MiniSource key={props.src} {...props}/>:<View><Text>当前平台暂不支持图像标注。</Text></View>
}
