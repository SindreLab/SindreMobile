import { Platform } from 'react-native'
import { createCameraMedia, currentNativeCamera } from './access'

/** 默认不引入硬件 SDK。挂载可选 Expo CameraHost 后仍用这组相同的业务入口。 */
export const { camera, image } = createCameraMedia(Platform.OS.toUpperCase(), currentNativeCamera)
export type { RecordVideoOptions, ContinuousScanOptions } from './access'
