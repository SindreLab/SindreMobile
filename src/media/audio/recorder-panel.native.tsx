import { View, Text, useColorScheme } from 'react-native'
import { Action, Entry, Group } from '../../ui/index.native.tsx'
import { useRecorder, type RecorderProps } from './recorder.ts'
import { nativeAudio } from './host.ts'
import palette from '../../theme/native-tokens.json'

/** 原生使用同一状态机与动作，宿主未绑定时明确提示。 */
export function AudioRecorder(props:RecorderProps) {
  const r=useRecorder(props.controller??nativeAudio(),props)
  const c=palette[useColorScheme()==='dark'?'dark':'light'], {ink,muted}=c
  return <Group title={props.title??'录音'}>
    <View style={{borderRadius:10,borderWidth:1,borderColor:c.line,backgroundColor:c.field,padding:16,alignItems:'center',gap:8}}>
      <Text style={{fontSize:12,color:muted}}>{r.label}</Text>
      <Text style={{fontSize:34,fontWeight:'600',fontVariant:['tabular-nums'],color:ink}}>{r.time}</Text>
      <View accessibilityLabel="实时相对音量" style={{flexDirection:'row',alignItems:'center',justifyContent:'center',gap:3,height:48}}>{r.levels.map((v,i)=>
        <View key={i} style={{height:v===null?4:Math.max(4,Math.round(v*44)),width:3,flexShrink:1,borderRadius:2,backgroundColor:v===null?muted:c.accent}} />)}</View>
      <Text style={{fontSize:12,color:muted}}>{r.meterHint}</Text>
    </View>
    {r.message&&<Entry title={r.message} tone="error" />}
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:8}}>
      {!r.busy?<><Action onPress={r.start} busy={r.playing}>开始录音</Action>
        {r.clip&&<Action secondary onPress={r.listen}>{r.playing?'停止试听':'试听'}</Action>}
        {r.clip&&props.onSave&&<Action secondary onPress={r.save} busy={r.playing}>保存</Action>}
        {r.clip&&<Action secondary onPress={r.discard} busy={r.playing}>丢弃</Action>}</>:<>
        {r.started&&<Action onPress={r.stop} busy={r.changing}>完成录音</Action>}
        {r.started&&!r.pauseUnsupported&&<Action secondary busy={r.changing} onPress={r.togglePause}>{r.paused?'继续':'暂停'}</Action>}
        <Action secondary onPress={r.cancel}>取消</Action></>}
    </View>
  </Group>
}
