import {bindNativeLanguageAudio,type NativeLanguageOptions} from './native/language-audio.ts'
/** H5/小程序不加载可选 Expo 模块；同一入口始终返回明确的平台状态。 */
export const createNativeLanguageAudio=(options:NativeLanguageOptions={})=>bindNativeLanguageAudio(()=>null,options)
