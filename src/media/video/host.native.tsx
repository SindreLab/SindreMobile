import {useEffect,useState,type ComponentType} from 'react'
import {Action,Group} from '../../ui/index.native.tsx'
import {setVideoPlaybackHost,type VideoPlayback} from './playback.ts'
import {lifecycle} from '../../app/lifecycle/index.native.ts'

/** 原生传入 createExpoVideoPlayer 构造的播放器。无宿主不假装播放成功。 */
export function VideoPlaybackHost({player:Player}:{player:ComponentType<{src:string;title?:string;onEnded?:()=>void;onError?:()=>void}>}) {
  const [request,setRequest]=useState<VideoPlayback>()
  useEffect(()=>setVideoPlaybackHost(job=>{setRequest(job);return()=>setRequest(old=>old===job?undefined:old)}),[Player])
  useEffect(()=>{if(!request)return;const sub=lifecycle.onChange(({state})=>{if(state==='background')request.cancel()});return()=>{if(sub.ok)sub.value()}},[request])
  return request?<Group title={request.title} action={<Action secondary onPress={request.cancel}>关闭</Action>}>
    <Player key={request.src} src={request.src} title={request.title} onEnded={request.ended} onError={request.failed} />
  </Group>:null
}
