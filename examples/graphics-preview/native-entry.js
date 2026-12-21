import React, { useEffect, useState } from 'react'
import { Linking } from 'react-native'
import { registerRootComponent } from 'expo'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { NativeGraphicsProvider } from 'sindremobile/graphics'
import Svg, { Path } from 'react-native-svg'
import GraphicsPreview from './examples/graphics-preview/index'

// 示例专用链接只切换同一合成零件的预览状态，不读文件或网络。
const previewMode = url => {
  if (url === 'sindre-graphics-qa://model') return 'model'
  if (url === 'sindre-graphics-qa://without-svg') return 'without-svg'
  return 'outline'
}
function Root() {
  const [mode, setMode] = useState('outline')
  useEffect(() => {
    let active = true, opened = false
    const subscription = Linking.addEventListener('url', ({ url }) => { opened = true; setMode(previewMode(url)) })
    Linking.getInitialURL().then(url => { if (active && !opened && url) setMode(previewMode(url)) }, () => {})
    return () => { active = false; subscription.remove() }
  }, [])
  const sample = React.createElement(GraphicsPreview, { key: mode, initial3D: mode === 'model' })
  return React.createElement(SafeAreaProvider, null, mode === 'without-svg' ? sample :
    React.createElement(NativeGraphicsProvider, { svg: Svg, path: Path }, sample))
}
registerRootComponent(Root)
