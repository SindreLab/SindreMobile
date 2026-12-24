import {bindNativeSpeech,type SpeechOptions} from './native/speech.ts'
/** 未选装时保持接口可导入；不转用云或系统麦克风。 */
export const createNativeSpeech=(options:SpeechOptions={})=>bindNativeSpeech(()=>null,options)
