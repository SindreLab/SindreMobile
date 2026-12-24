import { requireOptionalNativeModule } from 'expo'
import { bindNativeMediaPipe, type NativeVisionBridge, type NativeVisionOptions } from './native/adapter.ts'

/** 只有 Android / iOS 自定义宿主安装桥时才使用本机 SDK。Expo Go 不自带该模块。 */
export function createNativeMediaPipeAI(options: NativeVisionOptions = {}) {
  return bindNativeMediaPipe(() => requireOptionalNativeModule<NativeVisionBridge>('SindreMediaPipe'), options)
}

import {AppState} from 'react-native'
import {bindNativeVisionTasks,type NativeVisionTasksBridge,type NativeTaskOptions} from './native/vision.ts'
/** Single-shot and realtime tasks. An app that owns a native camera can inject its own frames. */
export function createNativeVision(options:NativeTaskOptions={}) {
  return bindNativeVisionTasks(()=>requireOptionalNativeModule<NativeVisionTasksBridge>('SindreMediaPipe'),options,stop=>{
    // iOS 权限弹窗会短暂 inactive，不能误当成应用离开。系统真正进入后台时立即终止。
    const sub=AppState.addEventListener('change',s=>{if(s==='background')stop()})
    if(AppState.currentState && AppState.currentState!=='active')queueMicrotask(stop)
    return ()=>sub.remove()
  })
}
