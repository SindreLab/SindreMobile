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
