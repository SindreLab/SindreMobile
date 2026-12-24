import { useState } from 'react'
import { getImageDistance, isImageMark, isImagePoint, type ImageAnnotatorProps, type ImageMark, type ImagePoint } from './annotation'

/** 三端共用编辑历史、像素坐标与标定，不把平台图形对象写进业务结果。 */
export function useImageMarks({initialMarks=[],pixelSpacing,onChange}:ImageAnnotatorProps,width:number,height:number) {
  const [history,setHistory]=useState(()=>{
    const rows=initialMarks.filter(m=>isImageMark(m,width,height))
    return {rows,end:rows.length,skipped:initialMarks.length-rows.length}
  })
  const [mode,changeMode]=useState<'distance'|'point'>('distance'),[start,setStart]=useState<ImagePoint|null>(null)
  const marks=history.rows.slice(0,history.end)
  let scaleValid=true
  try {getImageDistance([0,0],[1,1],pixelSpacing)} catch {scaleValid=false}
  function commit(rows:ImageMark[],end:number) {
    setHistory(h=>({...h,rows,end}));onChange?.(rows.slice(0,end))
  }
  function pick(p:ImagePoint) {
    if(!isImagePoint(p,width,height))return
    if(mode==='point')commit([...marks,{kind:'point',at:p}],marks.length+1)
    else if(scaleValid){
      if(!start)setStart(p)
      else if(start[0]!==p[0]||start[1]!==p[1]){
        commit([...marks,{kind:'distance',from:start,to:p}],marks.length+1);setStart(null)
      }
    }
  }
  const latest=[...marks].reverse().find((m):m is Extract<ImageMark,{kind:'distance'}>=>m.kind==='distance')
  const d=latest&&scaleValid?getImageDistance(latest.from,latest.to,pixelSpacing):null
  return {marks,mode,start,pick,skipped:history.skipped,
    hint:mode==='point'?'点选要标记的位置':!scaleValid?'像素间距无效，无法测距':start?'点选终点':'点选起点、终点',
    reading:d?Number(d.value.toFixed(2))+' '+d.unit:marks.length+' 项标注',
    canUndo:!!start||history.end>0,canRedo:!start&&history.end<history.rows.length,
    setMode:(m:typeof mode)=>{changeMode(m);setStart(null)},cancel:()=>setStart(null),
    undo:()=>{if(start)setStart(null);else if(history.end)commit(history.rows,history.end-1)},
    redo:()=>{if(!start&&history.end<history.rows.length)commit(history.rows,history.end+1)}}
}
