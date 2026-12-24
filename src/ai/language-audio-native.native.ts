import {requireOptionalNativeModule} from 'expo'
import {bindNativeLanguageAudio,type NativeLanguageBridge,type NativeLanguageOptions} from './native/language-audio.ts'
/** 自定义 Expo 宿主可按需安装本地音频/文本 Tasks。 */
export const createNativeLanguageAudio=(options:NativeLanguageOptions={})=>bindNativeLanguageAudio(
  ()=>requireOptionalNativeModule<NativeLanguageBridge>('SindreMediaPipeLanguage'),options)
