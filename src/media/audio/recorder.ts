import { useEffect, useRef, useState } from 'react'
import type { AudioController, Clip } from './session.ts'

export type RecorderProps = {
  controller?: AudioController
  title?: string
  maxDurationMs?: number
  /** 保存由调用者选择持久位置；成功回调时临时 Clip 所有权交给调用者。 */
  onSave?: (clip: Clip) => void | Promise<void>
}
const blank = () => Array<number|null>(36).fill(null)

export function useRecorder(audio:AudioController, props:RecorderProps) {
  const state=useRef({generation:0, abort:undefined as AbortController|undefined, clip:undefined as Clip|undefined,
    owned:false, listening:false, saving:false, startedAt:0, elapsed:0})
  const s=state.current
  const [busy,setBusy]=useState(false), [started,setStarted]=useState(false), [paused,setPaused]=useState(false)
  const [changing,setChanging]=useState(false), [pauseUnsupported,setPauseUnsupported]=useState(false)
  const [clip,setClip]=useState<Clip>(), [playing,setPlaying]=useState(false), [saving,setSaving]=useState(false), [message,setMessage]=useState('')
  const [levels,setLevels]=useState(blank), [millis,setMillis]=useState(0), [meterHint,setMeterHint]=useState('点击开始后显示相对电平')
  useEffect(()=>{
    // 切换录音宿主也必须回到可操作状态；迟到会话不能修改新面板。
    setBusy(false);setStarted(false);setPaused(false);setChanging(false);setPauseUnsupported(false);setPlaying(false);setSaving(false)
    setClip(undefined);setMillis(0);setLevels(blank());setMessage('');setMeterHint('点击开始后显示相对电平')
    return()=>{
      s.generation++;s.abort?.abort();s.abort=undefined
      if(s.listening)audio.stopPlayback()
      // 保存回调可能仍在使用临时文件，交给回调自己的完成/失败路径释放。
      if(!s.saving)s.clip?.release()
      s.clip=undefined;s.listening=false;s.owned=false;s.saving=false;s.startedAt=0;s.elapsed=0
    }
  },[audio])
  useEffect(()=>{
    if(!busy || !started || paused) return
    const tick=()=>{
      setMillis(s.elapsed+Date.now()-s.startedAt)
      const level=audio.getVolumeLevel()
      if(level.ok){setLevels(old=>[...old.slice(1),level.value]);setMeterHint('相对电平 · 不代表声压级')}
      else if(level.reason==='unsupported')setMeterHint('当前宿主不提供实时电平')
    }
    tick();const timer=setInterval(tick,100);return()=>clearInterval(timer)
  },[audio,busy,started,paused])
  const start=()=>{
    if(s.abort || s.listening || s.saving)return
    const generation=++s.generation, abort=new AbortController()
    s.abort=abort;s.owned=false;s.elapsed=0;s.startedAt=0
    setMessage('');setMillis(0);setLevels(blank());setBusy(true);setStarted(false);setPaused(false);setChanging(false);setPauseUnsupported(false)
    setMeterHint('正在准备麦克风')
    void audio.record({maxDurationMs:props.maxDurationMs,signal:abort.signal,onStart(){
      if(generation!==s.generation || abort.signal.aborted)return
      s.owned=true;s.startedAt=Date.now();setStarted(true)
    }}).then(result=>{
      if(generation!==s.generation){if(result.ok)result.value.release();return}
      if(s.owned && s.startedAt) setMillis(s.elapsed+Date.now()-s.startedAt)
      s.abort=undefined;s.owned=false;setBusy(false);setChanging(false);setStarted(false);setPaused(false)
      if(result.ok){s.clip?.release();s.clip=result.value;setClip(result.value);setMeterHint('录音已完成，可试听或保存')}
      else {if(result.reason!=='cancelled')setMessage(result.message);setMeterHint(result.reason==='cancelled'?'已取消本次录音':'录音未完成')}
    })
  }
  const cancel=()=>s.abort?.abort()
  const stop=()=>{if(s.owned){setChanging(true);audio.stopRecording()}}
  const togglePause=async()=>{
    if(!s.owned || changing)return
    const generation=s.generation;setChanging(true)
    const result=await (paused?audio.resumeRecording():audio.pauseRecording())
    if(generation!==s.generation || !s.owned)return
    setChanging(false)
    if(!result.ok){setMessage(result.message);if(result.reason==='unsupported')setPauseUnsupported(true);return}
    if(paused){s.startedAt=Date.now();setPaused(false)}
    else{s.elapsed+=Date.now()-s.startedAt;s.startedAt=0;setMillis(s.elapsed);setPaused(true);setMeterHint('已暂停')}
  }
  const listen=()=>{
    if(s.listening){audio.stopPlayback();return}
    if(!s.clip || s.abort || s.saving)return
    const generation=s.generation;s.listening=true;setPlaying(true);setMeterHint('正在试听')
    void audio.play(s.clip.uri).then(result=>{
      if(generation!==s.generation)return;s.listening=false
      setPlaying(false);setMeterHint(result.ok?'试听结束。':result.reason==='cancelled'?'已停止试听。':'试听未完成。');if(!result.ok&&result.reason!=='cancelled')setMessage(result.message)
    })
  }
  const discard=()=>{if(s.listening||s.abort||s.saving)return;s.clip?.release();s.clip=undefined;setClip(undefined);setLevels(blank());setMillis(0);setMeterHint('点击开始后显示相对电平')}
  const save=async()=>{
    if(!s.clip||s.listening||s.abort||s.saving||!props.onSave)return
    const selected=s.clip,generation=s.generation;s.saving=true;setSaving(true)
    try {
      await props.onSave(selected)
      if(generation===s.generation){s.clip=undefined;setClip(undefined);setMeterHint('已交给应用保存')}
    } catch {
      if(generation===s.generation)setMessage('保存请求失败，录音仍可重试。')
      else selected.release()
    } finally {if(generation===s.generation){s.saving=false;setSaving(false)}}
  }
  const seconds=Math.floor(Math.max(0,millis)/1000)
  return {busy,started,paused,changing,pauseUnsupported,clip,playing,saving,message,levels,meterHint,
    time:String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0'),
    label:busy?(started?(paused?'已暂停':'录音中'):'等待授权'):clip?'录音完成':'准备就绪',
    start,cancel,stop,togglePause,listen,discard,save}
}
