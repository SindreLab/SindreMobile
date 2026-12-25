import { useEffect, useRef, useState } from 'react'
import Taro, { useDidHide, useDidShow } from '@tarojs/taro'
import { Camera, View } from '@tarojs/components'
import { Group, Action } from '../../ui/index.tsx'
import { createWeChatScanPage } from './wechat-scan.ts'
import { cameraReason } from './scan.ts'
import type { ScanFrame } from './scan-view.ts'

/** 连续识码的可见微信取景页。完成、取消、退后台、卸载均结束会话；不会跳转码中链接。 */
export function ContinuousScanHost() {
  const [frame, setFrame] = useState<ScanFrame | null>(null)
  const [torch, setTorch] = useState(false)
  const page = useRef<ReturnType<typeof createWeChatScanPage> | null>(null)
  useDidShow(() => page.current?.activate())
  useDidHide(() => page.current?.hide())
  useEffect(() => {
    const mounted = createWeChatScanPage(f => { setTorch(false); setFrame(f) },
      () => typeof Taro.canIUse === 'function' && Taro.canIUse('camera.mode.scanCode'))
    page.current = mounted
    mounted.activate()
    return () => { mounted.dispose(); page.current = null }
  }, [])
  if (!frame) return null
  const current = page.current?.controller
  return <Group title={frame.kind === 'qr' ? '连续扫二维码' : '连续扫一维码'}>
    <Camera key={frame.id} mode="scanCode" devicePosition="back" flash={torch ? 'torch' : 'off'}
      style={{width:'100%',height:'280px',maxHeight:'52vh'}}
      onScanCode={e => current?.decode(frame, e.detail.type, e.detail.result)}
      onStop={() => current?.cancel(frame)}
      onError={e => {
        const reason = cameraReason(e.detail)
        current?.failed(frame, reason === 'execution_failed' ? 'unavailable' : reason)
      }} />
    <View>
      <Action secondary onPress={() => setTorch(previous => !previous)}>{torch ? '关闭补光' : '开启补光'}</Action>
      <Action onPress={() => current?.finish(frame)}>完成扫描</Action>
      <Action secondary onPress={() => current?.cancel(frame)}>取消扫描</Action>
    </View>
  </Group>
}
