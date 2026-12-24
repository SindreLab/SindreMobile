import React from 'react'
import {createRoot} from 'react-dom/client'
import {HandTracker} from '../../src/ai/vision/trackers'
import {createWebVision} from '../../src/ai/vision/web-tasks'
const runtime=createWebVision(()=>import('@mediapipe/tasks-vision'),{wasmRoot:'/sdk/vision/wasm',maxHands:2})
function App(){return <main style={{maxWidth:540,margin:'0 auto',padding:18}}>
  <nav style={{display:'flex',alignItems:'center',gap:10,height:44,borderBottom:'1px solid var(--sm-line)'}}>
    <span style={{width:7,height:7,borderRadius:3,background:'var(--sm-accent)'}}/><b>SindreMobile</b><span style={{color:'var(--sm-muted)'}}>/ Local AI</span>
  </nav>
  <p style={{fontSize:11,letterSpacing:2,fontWeight:700,color:'var(--sm-muted)',marginTop:28}}>VISION LAB · 01</p>
  <h1 style={{fontSize:27,margin:'8px 0'}}>视觉工具</h1>
  <p style={{fontSize:13,lineHeight:1.6,color:'var(--sm-muted)',margin:'0 0 20px'}}>仅在本机处理。演示输入为自动生成的视频帧，不会开启摄像头。</p>
  <HandTracker runtime={runtime}/>
</main>}createRoot(document.getElementById('root')!).render(<App/>)
