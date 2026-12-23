import React, { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { createWebVision } from './web-tasks'
import type { TrackingSession } from './web-capture'

type Engine=ReturnType<typeof createWebVision>
export const VisionTrackerProvider=createContext<Engine | null>(null)
type Kind='hand'|'face'|'pose'|'object'
type Point={x:number;y:number}
type Shape={handedness?:{score:number}[][];landmarks?:Point[][];faceLandmarks?:Point[][];detections?:{boundingBox?:{originX:number;originY:number;width:number;height:number};categories:{score:number}[]}[]}
export interface TrackerProps { runtime?:Engine; onResult?:(value:unknown)=>void; className?:string }
const names={hand:'手部跟踪',face:'面部标志点',pose:'姿态跟踪',object:'物体检测'}
function overlay(canvas:HTMLCanvasElement,video:HTMLVideoElement,out:Shape) {
  if(!video.videoWidth||!video.videoHeight)return 0
  if(canvas.width!==video.videoWidth)canvas.width=video.videoWidth
  if(canvas.height!==video.videoHeight)canvas.height=video.videoHeight
  const ctx=canvas.getContext('2d');if(!ctx)return 0
  const w=canvas.width,h=canvas.height,s=Math.max(1,w/480)
  ctx.clearRect(0,0,w,h);ctx.fillStyle='#ceffe7';ctx.strokeStyle='#2fd19b';ctx.lineWidth=2*s
  const groups=out.landmarks??out.faceLandmarks??[]
  for(const group of groups)for(const p of group){
    if(!Number.isFinite(p.x)||!Number.isFinite(p.y))continue
    ctx.beginPath();ctx.arc(p.x*w,p.y*h,1.4*s,0,Math.PI*2);ctx.fill()
  }
  for(const det of out.detections??[]){const b=det.boundingBox;if(b)ctx.strokeRect(b.originX,b.originY,b.width,b.height)}
  return out.detections?.length??groups.length
}
function Tracker({kind,runtime,onResult,className}:TrackerProps&{kind:Kind}){
  const parent=useContext(VisionTrackerProvider),engine=runtime??parent
  const video=useRef<HTMLVideoElement>(null),canvas=useRef<HTMLCanvasElement>(null)
  const job=useRef<AbortController|null>(null),session=useRef<TrackingSession|null>(null)
  const [state,change]=useState<'idle'|'starting'|'running'>('idle'),[side,setSide]=useState<'user'|'environment'>('user')
  const [notice,setNotice]=useState('未打开摄像头'),[count,setCount]=useState(0),[score,setScore]=useState<number|null>(null)
  useEffect(()=>()=>{job.current?.abort();job.current=null;session.current?.stop()},[engine,kind])
  function stop(){
    job.current?.abort();job.current=null;session.current?.stop();session.current=null
    if(canvas.current)canvas.current.getContext('2d')?.clearRect(0,0,canvas.current.width,canvas.current.height)
    change('idle');setCount(0);setScore(null);setNotice('已停止，摄像头已释放')
  }
  async function start(){
    if(job.current)return
    if(!engine||!video.current||!canvas.current){setNotice('本页面尚未配置可用的本机识别。');return}
    const controller=new AbortController();job.current=controller;change('starting');setNotice('正在准备模型和摄像头…')
    const read=({hand:engine.vision.trackHand,face:engine.vision.trackFaceLandmarks,pose:engine.vision.trackPose,object:engine.vision.trackObject})[kind]
    const receive=(out:Shape)=>{if(job.current!==controller)return;const scores=(out.detections?.flatMap(d=>d.categories.map(x=>x.score))??out.handedness?.flatMap(h=>h.map(x=>x.score))??[]).filter(Number.isFinite);setScore(scores.length?Math.max(...scores):null);if(canvas.current&&video.current)setCount(overlay(canvas.current,video.current,out));onResult?.(out)}
    const result=await read(receive,{preview:video.current,signal:controller.signal,facingMode:side,onError:m=>{if(job.current===controller)setNotice(m)}})
    if(job.current!==controller){if(result.ok)result.value.stop();return}
    if(!result.ok){job.current=null;change('idle');setNotice(result.message);return}
    session.current=result.value;change('running');setNotice('正在本机识别')
    await result.value.finished
    if(job.current===controller){job.current=null;session.current=null;change('idle');setCount(0);setScore(null);setNotice('跟踪已结束')}
  }
  const buttonStyle:React.CSSProperties={font:'inherit',padding:'8px 14px',minHeight:44,borderRadius:8,border:'1px solid var(--sm-control-line,#9da9a4)',background:'var(--sm-field,#eff2f0)',color:'var(--sm-ink,#202724)',cursor:'pointer'}
  return <section className={['sm-vision-tracker',className].filter(Boolean).join(' ')} aria-label={names[kind]} style={{color:'var(--sm-ink,#202724)',padding:16,border:'1px solid var(--sm-line,#ccd2ce)',borderRadius:14,background:'var(--sm-paper,#fbfbf8)',maxWidth:560}}>
    <style>{'.sm-vision-tracker button{touch-action:manipulation;box-shadow:0 1px 2px rgba(16,27,26,.16);transition:transform 110ms,box-shadow 110ms}.sm-vision-tracker button:enabled:active{transform:translateY(1px);box-shadow:inset 0 1px 2px rgba(16,27,26,.25)}.sm-vision-tracker button:focus-visible{outline:2px solid var(--sm-focus,#2154c9);outline-offset:3px}.sm-vision-tracker button:disabled{opacity:.52;cursor:not-allowed}@media(prefers-reduced-motion:reduce){.sm-vision-tracker button{transition:none}}'}</style>
    <header style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:8}}>
      <h2 style={{fontSize:'1.1rem',margin:0}}>{names[kind]}</h2><span style={{fontSize:13,color:'var(--sm-muted,#54625c)'}}>本机识别</span>
    </header>
    <div style={{position:'relative',width:'100%',margin:'12px 0',background:'#202724',borderRadius:8,overflow:'hidden',aspectRatio:'4 / 3'}}>
      <video ref={video} muted playsInline style={{width:'100%',height:'100%',objectFit:'contain'}}/>
      {state!=='running' && <div aria-hidden="true" style={{position:'absolute',inset:0,display:'grid',placeContent:'center',justifyItems:'center',gap:9,color:'#d6dfd8',pointerEvents:'none'}}>
        <svg viewBox="0 0 56 46" width="48" height="40" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 13V5Q2 2 5 2h11m24 0h11q3 0 3 3v8m0 20v8q0 3-3 3H40m-24 0H5q-3 0-3-3v-8"/><path d="M22 23h12m-6-6v12" opacity=".55"/></svg>
        <span style={{fontSize:12,letterSpacing:'.08em'}}>{state==='starting'?'正在准备取景器':'取景器待命'}</span>
      </div>}
      <canvas ref={canvas} aria-hidden="true" style={{position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'contain',pointerEvents:'none'}}/>
    </div>
    <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
      <button type="button" style={{...buttonStyle,background:'var(--sm-accent,#245846)',color:'var(--sm-on-accent,#fff)'}} onClick={()=>{if(state==='idle')void start();else stop()}}>{state==='idle'?'开始':state==='starting'?'取消':'停止'}</button>
      <button type="button" style={buttonStyle} disabled={state!=='idle'} onClick={()=>setSide(v=>v==='user'?'environment':'user')}>{side==='user'?'前摄':'后摄'} · 切换</button>
      <span role="status" style={{fontSize:13,color:'var(--sm-muted,#54625c)'}}>{notice}{state==='running'?' · '+count+' 个目标':''}{state==='running'&&score!==null?' · '+Math.round(score*100)+'%':''}</span>
    </div>
  </section>
}
export const HandTracker=(p:TrackerProps)=><Tracker {...p} kind="hand"/>
export const FaceTracker=(p:TrackerProps)=><Tracker {...p} kind="face"/>
export const PoseTracker=(p:TrackerProps)=><Tracker {...p} kind="pose"/>
export const ObjectDetector=(p:TrackerProps)=><Tracker {...p} kind="object"/>
