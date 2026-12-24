import {requireOptionalNativeModule} from 'expo'
import {bindNativeSpeech,type SpeechOptions,type SpeechBridge} from './native/speech.ts'
/** 创建选装宿主的本地语音入口；初始化不读取输入、不请求权限。 */
export const createNativeSpeech=(options:SpeechOptions={})=>bindNativeSpeech(()=>requireOptionalNativeModule<SpeechBridge>('SindreLocalSpeech'),options)
