import { requireOptionalNativeModule } from 'expo'
import { bindNativeMediaPipe, type NativeVisionBridge, type NativeVisionOptions } from './native/adapter.ts'

/** 只有 Android / iOS 自定义宿主安装桥时才使用本机 SDK。Expo Go 不自带该模块。 */
export function createNativeMediaPipeAI(options: NativeVisionOptions = {}) {
  return bindNativeMediaPipe(() => requireOptionalNativeModule<NativeVisionBridge>('SindreMediaPipe'), options)
}
