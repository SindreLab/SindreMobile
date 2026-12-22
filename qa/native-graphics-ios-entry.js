import React, { useEffect, useState } from 'react'
import { View } from 'react-native'
import { registerRootComponent } from 'expo'
import { File, Paths } from 'expo-file-system'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { NativeGraphicsProvider } from 'sindremobile/graphics'
import Svg, { Path } from 'react-native-svg'
import GraphicsPreview from './examples/graphics-preview/index'

// 仅 iOS Simulator 专用入口，桌面宿主写应用自己的 Documents，无外链、摄像头或网络。
const phases = ['outline', 'unsupported-3d', 'without-svg-provider', 'restored', 'outline-dark']
const marker = ['#f34a12', '#15a96e', '#f0a310', '#bb34a9', '#14bfd3']
const command = new File(Paths.document, '.sindre-graphics-phase')

function Root() {
  const [phase, setPhase] = useState(0)
  useEffect(() => {
    let current = 0
    const readPhase = () => {
      try {
        const next = phases.indexOf(command.textSync().trim())
        if (next === current + 1) {
          current = next
          setPhase(next)
          if (next === phases.length - 1) clearInterval(timer)
        }
      } catch { /* 模拟器尚未下达命令；宿主会限时等待画面确认。 */ }
    }
    const timer = setInterval(readPhase, 180)
    return () => clearInterval(timer)
  }, [])
  const scene = Math.min(phase, 3)
  const sample = React.createElement(GraphicsPreview, { key: scene, initial3D: scene === 1 })
  const preview = scene === 2 ? sample : React.createElement(NativeGraphicsProvider, { svg: Svg, path: Path }, sample)
  return React.createElement(SafeAreaProvider, null, preview,
    React.createElement(View, { pointerEvents: 'none', accessible: false, style: {
      position: 'absolute', right: 8, bottom: 96, width: 12, height: 12,
      zIndex: 10, backgroundColor: marker[phase],
    } }))
}
registerRootComponent(Root)
