import React, { useEffect, useMemo, useState } from 'react'
import { Appearance, Platform, Text, View } from 'react-native'
import { registerRootComponent } from 'expo'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import Svg, { Path } from 'react-native-svg'
import { Action, Group, Screen } from 'sindremobile'
import { LineDrawing, NativeGraphicsProvider, ThreeViewer } from 'sindremobile/graphics'
import { makePart } from './examples/field-notes/pages/index/part'

const part = makePart()
const androidSteps = Platform.OS === 'android' && process.env.EXPO_PUBLIC_SM_STL_ANDROID_STEPS === '1'
const detail = error => error instanceof Error ? error.message.slice(0, 140) : '原生模块未能加载。'

function GlProbe() {
  const glView = useMemo(() => {
    try { return { View: require('expo-gl').GLView } } catch (error) { return { error: detail(error) } }
  }, [])
  const [status, setStatus] = useState('正在准备原生 GL…')
  if (!glView.View) return <Text>原生 GL 不可用：{glView.error}</Text>
  return <View>
    <glView.View style={{ height: 190 }} onContextCreate={gl => {
      try {
        gl.clearColor(.06, .48, .65, 1)
        gl.clear(gl.COLOR_BUFFER_BIT)
        gl.endFrameEXP()
        setStatus('原生 GL 清屏已提交 · ' + String(gl.getParameter(gl.VERSION)).slice(0, 90))
      } catch (error) { setStatus('原生 GL 不可用：' + detail(error)) }
    }} />
    <Text accessibilityLiveRegion="polite">{status}</Text>
  </View>
}

function Root() {
  const [phase, setPhase] = useState(0)
  const [mode, setMode] = useState(androidSteps ? 'outline' : 'three')
  useEffect(() => {
    if (process.env.EXPO_PUBLIC_SM_STL_SIM_STEPS !== '1') return
    let previous = Appearance.getColorScheme()
    const sub = Appearance.addChangeListener(({ colorScheme }) => {
      if (colorScheme === 'dark' && previous !== 'dark') setPhase(p => Math.min(4, p + 1))
      previous = colorScheme
    })
    return () => sub.remove()
  }, [])
  const showModel = phase < 4 && mode === 'three'
  const load3d = showModel && phase < 3
  const lab = useMemo(() => {
    if (!load3d) return {}
    try { return require('./examples/field-notes/pages/index/preview') }
    catch (error) { return { error: detail(error) } }
  }, [load3d])
  const toggleText = showModel ? '查看二维' : mode === 'probe' || !androidSteps ? '查看三维' : '测试原生 GL'
  const toggle = () => setMode(showModel ? 'outline' : mode === 'probe' || !androidSteps ? 'three' : 'probe')
  const content = showModel
    ? <ThreeViewer src={part.bytes} label="偏心衬套三维视图" />
    : mode === 'probe' ? <GlProbe />
      : <LineDrawing paths={part.paths} label="偏心衬套二维轮廓" />
  return <SafeAreaProvider>
    <NativeGraphicsProvider svg={Svg} path={Path} three={lab.ExpoStlPreview}>
      <Screen title="原生 STL 试验" caption="偏心衬套 · 合成网格">
        <Group title={showModel ? '立体预览' : mode === 'probe' ? '原生 GL 清屏' : '俯视轮廓'}
          action={<Action secondary onPress={toggle}>{toggleText}</Action>}>
          {lab.SimPhase ? <lab.SimPhase.Provider value={phase}>{content}</lab.SimPhase.Provider> : content}
          {lab.error ? <Text>原生三维不可用：{lab.error}</Text> : null}
        </Group>
      </Screen>
    </NativeGraphicsProvider>
  </SafeAreaProvider>
}
registerRootComponent(Root)
