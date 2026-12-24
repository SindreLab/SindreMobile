import { AppState, nativeCall } from '../wireless/runtime.native.ts'
import { NativeIssue } from '../../platform/wechat.ts'
import type { Result } from '../../platform/capability.ts'
import type { ExpoBiometricHost } from './index.ts'
export type { ExpoBiometricHost } from './index.ts'

let host: ExpoBiometricHost | undefined
let running = false
/** 原生入口绑定官方 expo-local-authentication。绑定不会弹窗；不装库的应用仍可启动。 */
export function setExpoBiometricHost(api?: ExpoBiometricHost): Result<void> {
  if (running) return { ok: false, reason: 'unavailable', message: '请先结束当前的生物识别。' }
  if (api && ['hasHardwareAsync','isEnrolledAsync','authenticateAsync'].some(k=>typeof api[k as keyof ExpoBiometricHost]!=='function'))
    return { ok: false, reason: 'execution_failed', message: '原生生物识别宿主不完整。' }
  host = api
  return { ok: true, value: undefined }
}
export const biometric = {
  /** 示例：await biometric.verify('查看本机记录')。仅校验本次用户操作；不缓存成功，不回退到 PIN。 */
  verify(message = '请验证你的身份') {
    return nativeCall<true>('biometric.verify', async () => {
      const api = host
      if (!api) throw new NativeIssue('unsupported', '原生应用未绑定 expo-local-authentication。')
      if (typeof message !== 'string' || !message.trim() || message.length > 160) throw new NativeIssue('execution_failed', '验证说明应为 1 至 160 个字符。')
      if (running || AppState.currentState !== 'active') throw new NativeIssue('unavailable', '请在前台发起一次生物验证。')
      running = true
      let stale = false
      let sub: { remove(): void } | undefined
      try {
        sub = AppState.addEventListener('change', state => { if (state === 'background') stale = true })
        if (!await api.hasHardwareAsync()) throw new NativeIssue('unsupported', '设备没有可用的生物识别硬件。')
        if (!await api.isEnrolledAsync()) throw new NativeIssue('unavailable', '请先在系统设置中录入生物凭据。')
        if (stale || AppState.currentState !== 'active') throw new NativeIssue('cancelled')
        const result = await api.authenticateAsync({ promptMessage: message.trim(), cancelLabel: '取消', fallbackLabel: '',
          disableDeviceFallback: true, biometricsSecurityLevel: 'strong' })
        if (stale) throw new NativeIssue('cancelled')
        if (result?.success === true && !result.warning && !result.error) return true
        const code=result?.error
        if (code && ['user_cancel','system_cancel','app_cancel','user_fallback'].includes(code)) throw new NativeIssue('cancelled')
        if (code==='missing_usage_description') throw new NativeIssue('unsupported', '原生安装包缺少 Face ID 用途声明。')
        if (code && ['not_available','not_enrolled','passcode_not_set','lockout','timeout','invalid_context'].includes(code)) throw new NativeIssue('unavailable')
        throw new NativeIssue('execution_failed','生物验证未通过。')
      } finally { running=false; sub?.remove() }
    })
  },
}
