import React from 'react'
import { registerRootComponent } from 'expo'
import { AppState, NativeModules, Platform } from 'react-native'
import Zeroconf from 'react-native-zeroconf'
import { configureNativeNearby } from 'sindremobile/connect'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import FieldNotes from './examples/field-notes/pages/index/index'
import sampleFeed from './sample-feed.json'

// 只登记惰性工厂。导入应用或渲染首屏都不扫描、不广播、不请求本地网络权限。
if (Platform.OS === 'android' || Platform.OS === 'ios') configureNativeNearby({
  platform: Platform.OS,
  available: () => !!NativeModules.RNZeroconf,
  create: () => new Zeroconf(),
  foreground: () => AppState.currentState === 'active',
  onBackground: stop => { const listener = AppState.addEventListener('change', s => {
    if (s === 'background') stop()
  }); return () => listener.remove() },
})

// 原生与 Taro 继续使用同一个业务页和同一项非敏感配置。
globalThis.__SINDRE_SAMPLE_FEED__ = sampleFeed
function Root() {
  return React.createElement(SafeAreaProvider, null, React.createElement(FieldNotes))
}
registerRootComponent(Root)
