import { useEffect, useRef, useState } from 'react'
import { Pressable, Text, View, useColorScheme } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { audio, VideoPlayer } from './binding'

const source = require('./check.mp4')
const dark = { paper:'#141820', ink:'#f2f4f9', sub:'#abb6cb', main:'#b9caff', on:'#172651' }
const light = { paper:'#f6f8fc', ink:'#14213b', sub:'#51617a', main:'#284fbd', on:'#fff' }

export default function MediaRoom() {
  const c = useColorScheme()==='dark' ? dark : light
  const operation=useRef(null), clip=useRef(null), live=useRef(true)
  const [phase,setPhase]=useState('idle'), [line,setLine]=useState('录音只保留在此页。')
  useEffect(() => { live.current=true; return () => {
    live.current=false
    if(operation.current==='record') audio.cancelRecording()
    if(operation.current==='play') audio.stopPlayback()
    clip.current?.release()
  } }, [])
  async function record() {
    operation.current='record'; setPhase('asking'); setLine('请按系统提示授权，或取消。')
    const r=await audio.record({ maxDurationMs:30_000, onStart() {
      if(live.current){setPhase('recording');setLine('正在录音，最多 30 秒。')}
    } })
    operation.current=null
    if(!live.current){if(r.ok)r.value.release();return}
    if(r.ok){clip.current?.release();clip.current=r.value}
    setLine(r.ok?'录音就绪，可试听。':r.message);setPhase('idle')
  }
  async function listen() {
    if(!clip.current)return
    operation.current='play';setPhase('playing');setLine('正在试听。')
    const r=await audio.play(clip.current.uri)
    operation.current=null
    if(live.current){setLine(r.ok?'试听结束。':r.message);setPhase('idle')}
  }
  const action=(label,onPress,secondary=false)=><Pressable accessibilityRole="button" onPress={onPress}
    style={({pressed})=>({minHeight:48,paddingHorizontal:16,justifyContent:'center',borderRadius:9,backgroundColor:secondary?'transparent':c.main,opacity:pressed ? 0.78 : 1})}><Text style={{fontWeight:'600',color:secondary?c.ink:c.on}}>{label}</Text></Pressable>
  return <SafeAreaView style={{flex:1,backgroundColor:c.paper,paddingHorizontal:18,paddingTop:20}}>
    <Text accessibilityRole="header" style={{color:c.ink,fontSize:27,fontWeight:'700'}}>媒体试音</Text>
    <View style={{flexDirection:'row',gap:8,flexWrap:'wrap',marginTop:20}}>
      {phase==='idle'&&action('开始录音',record)}{phase==='idle'&&clip.current&&action('试听录音',listen,true)}
      {phase==='recording'&&action('停止并保留',audio.stopRecording)}
      {(phase==='recording'||phase==='asking')&&action('取消录音',audio.cancelRecording,true)}
      {phase==='playing'&&action('停止试听',audio.stopPlayback,true)}
    </View>
    <Text accessibilityLiveRegion="polite" style={{color:c.sub,marginTop:9,marginBottom:24}}>{line}</Text>
    <VideoPlayer src={source} title="合成测试片" />
  </SafeAreaView>
}
