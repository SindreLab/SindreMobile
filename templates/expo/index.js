import React from 'react'
import { registerRootComponent } from 'expo'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import FieldNotes from './examples/field-notes/pages/index/index'
import sampleFeed from './sample-feed.json'

// 原生与 Taro 继续使用同一个业务页和同一项非敏感配置。
globalThis.__SINDRE_SAMPLE_FEED__ = sampleFeed
function Root() {
  return React.createElement(SafeAreaProvider, null, React.createElement(FieldNotes))
}
registerRootComponent(Root)
