import { View, Text } from '@tarojs/components'
import { Action, Entry, Group } from '../../ui/index.tsx'
import { audio } from './index.ts'
import { useRecorder, type RecorderProps } from './recorder.ts'
import './recorder.css'

/** 默认录音面板：只有点击才打开麦克风。无 UI 场景仍可直接调用 audio.record()。 */
export function AudioRecorder(props: RecorderProps) {
  const r = useRecorder(props.controller ?? audio, props)
  return <Group title={props.title ?? '录音'}>
    <View className="sm-recorder-display">
      <Text className="sm-recorder-state">{r.label}</Text>
      <Text className="sm-recorder-time">{r.time}</Text>
      <View className="sm-recorder-wave" aria-label="实时相对音量">{r.levels.map((v,i) =>
        <View key={i} className={'sm-recorder-bar'+(v===null?' sm-recorder-empty':'')} style={{height: (v===null?4:Math.max(4,Math.round(v*44)))+'px'}} />
      )}</View>
      <Text className="sm-recorder-hint">{r.meterHint}</Text>
    </View>
    {r.message && <Entry title={r.message} tone="error" />}
    {!r.busy ? <View className="sm-recorder-actions"><Action onPress={r.start} busy={r.playing||r.saving}>开始录音</Action>
      {r.clip && <Action secondary onPress={r.listen} busy={r.saving}>{r.playing?'停止试听':'试听'}</Action>}
      {r.clip && props.onSave && <Action secondary onPress={r.save} busy={r.playing||r.saving}>保存</Action>}
      {r.clip && <Action secondary onPress={r.discard} busy={r.playing||r.saving}>丢弃</Action>}
    </View> : <View className="sm-recorder-actions">
      {r.started && <Action onPress={r.stop} busy={r.changing}>完成录音</Action>}
      {r.started && !r.pauseUnsupported && <Action secondary onPress={r.togglePause} busy={r.changing}>{r.paused?'继续':'暂停'}</Action>}
      <Action secondary onPress={r.cancel}>取消</Action>
    </View>}
  </Group>
}
