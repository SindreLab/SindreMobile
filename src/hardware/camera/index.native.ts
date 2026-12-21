import { Platform } from 'react-native'
import { readQR } from './scan'

/** 原生相机尚未接入；不申请权限，保留相同的手工录入降级。 */
export const camera = { scanQRCode: () => readQR(Platform.OS.toUpperCase()) }
