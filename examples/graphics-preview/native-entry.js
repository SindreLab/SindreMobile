import React, { useEffect, useState } from 'react'
import { Appearance } from 'react-native'
import { registerRootComponent } from 'expo'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { NativeGraphicsProvider } from 'sindremobile/graphics'
import Svg, { Path } from 'react-native-svg'
import GraphicsPreview from './examples/graphics-preview/index'

function Root() {
  const [phase, setPhase] = useState(0)
  useEffect(() => {
    // 只有独立 iOS CI 样例使用主题切换作应用内测试信号，不依赖系统外链、授权或网络。
    if (process.env.EXPO_PUBLIC_SINDRE_GRAPHICS_QA_CYCLE !== '1') return
    let previous = Appearance.getColorScheme()
    const subscription = Appearance.addChangeListener(({ colorScheme }) => {
      if (colorScheme === 'dark' && previous !== 'dark') setPhase(value => Math.min(3, value + 1))
      previous = colorScheme
    })
    return () => subscription.remove()
  }, [])
  const sample = React.createElement(GraphicsPreview, { key: phase, initial3D: phase === 1 })
  return React.createElement(SafeAreaProvider, null, phase === 2 ? sample :
    React.createElement(NativeGraphicsProvider, { svg: Svg, path: Path }, sample))
}
registerRootComponent(Root)
