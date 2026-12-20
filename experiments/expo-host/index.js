import React from 'react'
import { registerRootComponent } from 'expo'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import FieldNotes from '../../examples/field-notes/pages/index/index'
// 与 Taro 构建常量同名；示例配置不含身份凭据。
globalThis.__SINDRE_SAMPLE_FEED__ = 'https://api.github.com/repos/SindreYang/SindreMobile/commits?per_page=3'
registerRootComponent(() => React.createElement(SafeAreaProvider,null,React.createElement(FieldNotes)))
