import {useEffect,useState} from 'react'
import {Action,Group} from '../../ui/index.tsx'
import {VideoPlayer} from './index.tsx'
import {setVideoPlaybackHost,type VideoPlayback} from './playback.ts'
import {lifecycle} from '../../app/lifecycle/index.ts'

/** 小程序 App 根挂载一次，即可用 video.play() 打开受控播放页。 */
export function VideoPlaybackHost() {
  const [request,setRequest]=useState<VideoPlayback>()
  useEffect(()=>setVideoPlaybackHost(job=>{setRequest(job);return()=>setRequest(old=>old===job?undefined:old)}),[])
  useEffect(()=>{if(!request)return;const sub=lifecycle.onChange(({state})=>{if(state==='background')request.cancel()});return()=>{if(sub.ok)sub.value()}},[request])
  if(!request)return null
  return <Group title={request.title} action={<Action secondary onPress={request.cancel}>关闭</Action>}>
    <VideoPlayer key={request.src} src={request.src} title={request.title} onEnded={request.ended} onError={request.failed} />
  </Group>
}
