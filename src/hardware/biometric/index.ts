import { capabilityFailure } from '../../platform/capability.ts'
import { wechat } from '../../platform/wechat.ts'

/** 对接 expo-local-authentication 的公开接口，不读取或传输指纹、面部数据。 */
export interface ExpoBiometricHost {
  hasHardwareAsync(): Promise<boolean>
  isEnrolledAsync(): Promise<boolean>
  authenticateAsync(options: {
    promptMessage: string; cancelLabel: string; fallbackLabel: string
    disableDeviceFallback: true; biometricsSecurityLevel: 'strong'
  }): Promise<{success: boolean; error?: string; warning?: string}>
}
/** 仅原生应用可绑定。微信 SOTER、浏览器 WebAuthn 不等同于本地生物校验。 */
export function setExpoBiometricHost(_host?: ExpoBiometricHost) {
  return capabilityFailure<void>('biometric.bind', wechat().platform, 'unsupported', '此端没有原生生物识别宿主。')
}
export const biometric = {
  /** 示例：用户点击后 await biometric.verify()。不是服务端登录或支付凭据。 */
  async verify(_message?: string) {
    return capabilityFailure<true>('biometric.verify', wechat().platform, 'unsupported', '此端未接入本机生物识别。')
  },
}
