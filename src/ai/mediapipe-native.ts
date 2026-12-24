import { bindNativeMediaPipe, type NativeVisionOptions } from './native/adapter.ts'

/** H5 / 小程序无此原生模块；调用统一返回 unsupported，不引入 Expo 或模型。 */
export function createNativeMediaPipeAI(options: NativeVisionOptions = {}) {
  return bindNativeMediaPipe(() => null, options)
}

import {bindNativeVisionTasks,type NativeTaskOptions} from './native/vision.ts'
export function createNativeVision(options:NativeTaskOptions={}) {return bindNativeVisionTasks(()=>null,options)}
