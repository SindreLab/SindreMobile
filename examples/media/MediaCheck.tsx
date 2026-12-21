import { useEffect, useRef, useState } from 'react'
import { Action, Entry, Group, Screen } from 'sindremobile'
import { audio, VideoPlayer, type Clip } from 'sindremobile/media'

/** 独立技术样例：明确点击才启用麦克风，切页取消；音频仅保留在当前页面。 */
export default function MediaCheck() {
  const [phase, setPhase] = useState<'idle'|'asking'|'recording'|'playing'>('idle')
  const [message, setMessage] = useState('录音仅保留在此页。')
  const clip = useRef<Clip>(), live = useRef(false)
  const pending = useRef<'record'|'play'|null>(null)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
      if (pending.current === 'record') audio.cancelRecording()
      if (pending.current === 'play') audio.stopPlayback()
      clip.current?.release()
    }
  }, [])
  async function record() {
    pending.current = 'record'; setPhase('asking'); setMessage('请允许使用麦克风，或取消。')
    const r = await audio.record({ maxDurationMs: 30000, onStart() {
      if (live.current) { setPhase('recording'); setMessage('正在录音，最多 30 秒。') }
    } })
    pending.current = null
    if (!live.current) { if (r.ok) r.value.release(); return }
    if (r.ok) { clip.current?.release(); clip.current = r.value }
    setMessage(r.ok ? '录音就绪，可试听。' : r.message); setPhase('idle')
  }
  async function play() {
    if (!clip.current) return
    pending.current = 'play'; setPhase('playing'); setMessage('正在试听。')
    const r = await audio.play(clip.current.uri)
    pending.current = null
    if (live.current) { setMessage(r.ok ? '试听结束。' : r.message); setPhase('idle') }
  }
  return <Screen title="媒体试音" caption="音频与视频">
    <Group title="录音">
      {phase === 'idle' && <Action onPress={record}>开始录音</Action>}
      {phase === 'recording' && <Action onPress={audio.stopRecording}>停止并保留</Action>}
      {(phase === 'asking' || phase === 'recording') && <Action secondary onPress={audio.cancelRecording}>取消录音</Action>}
      {phase === 'idle' && clip.current && <Action secondary onPress={play}>试听录音</Action>}
      {phase === 'playing' && <Action secondary onPress={audio.stopPlayback}>停止试听</Action>}
      <Entry tone="info" title={message} />
    </Group>
    <Group title="视频"><VideoPlayer src="/fixtures/check.mp4" title="合成测试片" /></Group>
  </Screen>
}
