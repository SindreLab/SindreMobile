import * as RN from 'react-native'
import { optional, NativeIssue } from '../../platform/wechat.ts'
import { afterSettingsReturn } from '../permission/return.native.ts'
import type { Accessibility, AccessibilityPreferences } from './accessibility.ts'
export type { AccessibilityPreferences } from './accessibility.ts'
import { nativeActions, type NativeSystem, type NativeActionHosts } from './core.ts'
import type { Result } from '../../platform/capability.ts'
export type { SharedFile, NativeActionHosts } from './core.ts'

let hosts: NativeActionHosts = {}
/** 用到剪贴板或本地文件分享时，在原生入口绑定 Expo 模块；空对象解除绑定。 */
export function setNativeActionHosts(value: NativeActionHosts = {}): Result<void> {
  hosts = { ...value }
  return { ok: true, value: undefined }
}

export const { phone, clipboard, share } = nativeActions(() => require('react-native') as NativeSystem, () => hosts)

/** 单一偏好读取失败不丢掉另一项，且不把缺失值伪造为 false。 */
async function readAccessibility(): Promise<AccessibilityPreferences> {
  if (!['android', 'ios'].includes(RN.Platform.OS)) throw new NativeIssue('unsupported')
  const api = RN.AccessibilityInfo
  if (!api || (!api.isScreenReaderEnabled && !api.isReduceMotionEnabled)) throw new NativeIssue('unsupported')
  const get = async (read?: () => Promise<boolean>) => {
    try {
      const value = await read?.()
      return typeof value === 'boolean' ? value : null
    } catch { return null }
  }
  const [screenReader, reduceMotion] = await Promise.all([
    get(api.isScreenReaderEnabled?.bind(api)), get(api.isReduceMotionEnabled?.bind(api)),
  ])
  if (screenReader === null && reduceMotion === null) throw new NativeIssue('unavailable', '系统暂未报告辅助偏好。')
  return {screenReader, reduceMotion}
}
let awaitingSettings = false
export const accessibility: Accessibility = {
  getStatus: () => optional('accessibility.getStatus', {platform: RN.Platform.OS}, readAccessibility),
  /** 仅由用户点击触发；设置往返后重新读取系统偏好，不是辅助服务授权。 */
  openSettings: (options = {}) => optional('accessibility.openSettings', {platform: RN.Platform.OS}, async () => {
    if (RN.Platform.OS !== 'android' || typeof RN.Linking.sendIntent !== 'function')
      throw new NativeIssue('unsupported', '此平台不支持打开系统无障碍设置。')
    if (awaitingSettings) throw new NativeIssue('unavailable', '无障碍设置已在等待返回。')
    awaitingSettings = true
    try {
      return await afterSettingsReturn(async () => {
        try { await RN.Linking.sendIntent('android.settings.ACCESSIBILITY_SETTINGS') }
        catch { throw new NativeIssue('unavailable', '此设备未提供可打开的无障碍设置页面。') }
      }, readAccessibility, options)
    } finally { awaitingSettings = false }
  }),
}
