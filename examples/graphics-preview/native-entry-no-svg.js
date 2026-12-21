import React from 'react'
import { registerRootComponent } from 'expo'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import GraphicsPreview from './examples/graphics-preview/index'

// 无原生图形依赖的 Expo 业务也可导入相同的 LineDrawing、ThreeViewer。
function Root() {
  return React.createElement(SafeAreaProvider, null, React.createElement(GraphicsPreview))
}
registerRootComponent(Root)
