import { Platform } from 'react-native'
import { readQR } from '../../../src/hardware/camera/scan'
/** 实验宿主暂没有原生相机，和其他端共用已验证的手工输入降级，绝不冒充设备扫码。 */
export const camera = { scanQRCode() { return readQR(Platform.OS.toUpperCase()) } }
