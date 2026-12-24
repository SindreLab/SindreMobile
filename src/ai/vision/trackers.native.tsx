import React,{createContext,useContext,useEffect,useRef,useState} from 'react'
import {Pressable,Text,View,useColorScheme,StyleSheet} from 'react-native'
import palette from '../../theme/native-tokens.json'
import {projectOverlay} from './tracker-layout'
import type {bindNativeVisionTasks,NativeFrames,NativeResults} from '../native/vision'

type Engine=ReturnType<typeof bindNativeVisionTasks>
type Kind='hand'|'face'|'pose'|'object'
type Side='user'|'environment'
type Session={stop():void;finished:Promise<void>}
type Host={
  runtime:Engine
  /** 预览的图像缩放与镜像策略；仅影响叠加层。 */
  previewFit?:'cover'|'contain'|'stretch';mirrorFront?:boolean
  /** 宿主保留摄像头权限、镜头和预览所有权；只有 pressed Start 才挂载。 */
  Camera:React.ComponentType<{facing:Side;onFrames:(src:NativeFrames)=>void;onError:(reason?:string)=>void}>
}
export const VisionTrackerProvider=createContext<Host|null>(null)
export interface TrackerProps{host?:Host;onResult?:(result:unknown)=>void}
function boundScore(r:unknown):number|null{
  if(!r||typeof r!=='object')return null
  const src=r as {detections?:NativeResults['object']['detections'];handedness?:NativeResults['hand']['handedness']}
  const scores=(src.detections?.flatMap(d=>d.categories)??src.handedness?.flat()??[]).map(c=>c.score).filter(s=>Number.isFinite(s)&&s>=0&&s<=1)
  return scores.length?Math.max(...scores):null
}
const title={hand:'手部跟踪',face:'面部标志点',pose:'姿态跟踪',object:'物体检测'}
function NativeTracker({kind,host,onResult}:TrackerProps&{kind:Kind}){
  const inherited=useContext(VisionTrackerProvider),env=host??inherited
  const colors=palette[useColorScheme()==='dark'?'dark':'light']
  const [side,sideTo]=useState<Side>('user'),[active,setActive]=useState(false),[source,setSource]=useState<NativeFrames|null>(null)
  const [message,say]=useState('未开始'),[count,countTo]=useState(0)
  const [view,setView]=useState({w:0,h:0}),[overlay,draw]=useState<ReturnType<typeof projectOverlay>|null>(null)
  const viewRef=useRef(view);viewRef.current=view
  const cb=useRef(onResult);cb.current=onResult
  const job=useRef<AbortController|null>(null),session=useRef<Session|null>(null)
  const stop=()=>{job.current?.abort();job.current=null;session.current?.stop();session.current=null;setActive(false);setSource(null);draw(null);countTo(0);say('已停止')}
  useEffect(()=>{if(!active||!env||!source)return;const own=new AbortController();job.current=own;let live=true
    const tracking=({hand:env.runtime.vision.trackHand,face:env.runtime.vision.trackFaceLandmarks,pose:env.runtime.vision.trackPose,object:env.runtime.vision.trackObject})[kind]
    const onFrame=(r:NativeResults['hand']|NativeResults['faceLandmarks']|NativeResults['pose']|NativeResults['object'])=>{
      if(!live)return
      const groups='landmarks'in r?r.landmarks:'faceLandmarks'in r?r.faceLandmarks:[]
      const bounds='detections'in r?r.detections:[], scores=boundScore(r)
      draw(projectOverlay(viewRef.current, r.imageSize, groups.flat(), bounds, env.previewFit??'stretch',side==='user'&&env.mirrorFront===true,scores))
      countTo('detections'in r?r.detections.length:groups.length);cb.current?.(r)
    }
    void tracking(onFrame,{frames:source,signal:own.signal,onError:m=>{if(live)say(m)}}).then(async r=>{
      if(!live){if(r.ok)r.value.stop();return}
      if(!r.ok){say(r.message);setActive(false);setSource(null);return}
      session.current=r.value;say('正在本地识别');await r.value.finished
      if(live){setActive(false);setSource(null);draw(null);countTo(0);say('会话已结束')}
    })
    return ()=>{live=false;own.abort();session.current?.stop();session.current=null}
  },[active,source,env,kind,side])
  const click=()=>{if(active){stop();return}if(!env){say('宿主未配置原生相机预览；可以使用已提供的图像。');return}
    countTo(0);say('正在准备摄像头…');setActive(true)}
  const action=(text:string,onPress:()=>void,disabled=false)=><Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={onPress}
    style={({pressed})=>[styles.button,{borderColor:colors.line,opacity:disabled ? 0.45 : pressed ? 0.72 : 1}]}><Text style={{color:colors.ink}}>{text}</Text></Pressable>
  return <View style={[styles.card,{backgroundColor:colors.paper,borderColor:colors.line}]}>
    <Text accessibilityRole="header" style={[styles.title,{color:colors.ink}]}>{title[kind]}</Text>
    <View style={styles.preview} onLayout={e=>{const {width:w,height:h}=e.nativeEvent.layout;setView({w,h})}}>{active&&env?<env.Camera facing={side} onFrames={setSource} onError={reason=>{stop();say(reason??'摄像头未就绪，请检查相机权限。')}}/>:null}
      <View pointerEvents="none" accessible={false} style={StyleSheet.absoluteFill}>
        {overlay?.boxes.map((box,i)=><View key={'b'+i} style={[styles.box,{left:box.x,top:box.y,width:box.w,height:box.h}]}/>)}
        {overlay?.marks.map((p,i)=><View key={'p'+i} style={[styles.dot,{left:p.x,top:p.y}]}/>)}
      </View>
    </View>
    <View style={styles.controls}>{action(active?'停止':'开始',click)}{action(side==='user'?'前置 · 切换':'后置 · 切换',()=>sideTo(side==='user'?'environment':'user'),active)}</View>
    <Text accessibilityLiveRegion="polite" style={{color:colors.muted}}>{message}{active?' · '+count+' 个目标':''}{active&&overlay?.score!=null?' · '+(kind==='hand'?'左右手分类 ':'检测分数 ')+Math.round(overlay.score*100)+'%':''}</Text>
  </View>
}
const styles=StyleSheet.create({card:{padding:16,borderWidth:1,borderRadius:14,gap:10},title:{fontSize:18,fontWeight:'600'},preview:{width:'100%',aspectRatio:4/3,backgroundColor:'#202724',overflow:'hidden',borderRadius:8},
  box:{position:'absolute',borderWidth:2,borderRadius:3,borderColor:'#ceffe7'},dot:{position:'absolute',width:3,height:3,borderRadius:2,backgroundColor:'#ceffe7'},controls:{flexDirection:'row',gap:8},button:{minHeight:44,paddingHorizontal:14,borderWidth:1,borderRadius:8,justifyContent:'center'}})
export const HandTracker=(props:TrackerProps)=><NativeTracker {...props} kind="hand"/>
export const FaceTracker=(props:TrackerProps)=><NativeTracker {...props} kind="face"/>
export const PoseTracker=(props:TrackerProps)=><NativeTracker {...props} kind="pose"/>
export const ObjectDetector=(props:TrackerProps)=><NativeTracker {...props} kind="object"/>
