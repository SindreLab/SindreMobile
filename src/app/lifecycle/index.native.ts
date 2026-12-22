import { fromNativeAppState, type NativeStatePort } from './observe.ts'
export type { AppState, AppChange } from './observe.ts'

// 仅 Metro 的 native 入口引用宿主自带的 react-native；H5/小程序不加载原生包。
const { AppState } = require('react-native') as { AppState: NativeStatePort }
export const lifecycle = fromNativeAppState(AppState)
