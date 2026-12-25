import { native, NativeIssue, wechat } from '../../platform/wechat.ts'
import type { Accessibility } from './accessibility.ts'
export type { AccessibilityPreferences } from './accessibility.ts'
import { capabilityFailure } from '../../platform/capability.ts'
import { localPath, makeActions, type ActionHost, type NativeActionHosts } from './core.ts'
export type { SharedFile, NativeActionHosts } from './core.ts'

function gesture() {
  if (document.visibilityState === 'hidden' || navigator.userActivation?.isActive === false)
    throw new NativeIssue('unavailable', '请直接点击按钮执行此操作。')
}

function current(): ActionHost {
  const host = wechat()
  if (host.platform === 'WEAPP') {
    const submit = async (name: string, args: Record<string, unknown>) => {
      await native(host, name, args, { timeoutMs: 120_000 })
    }
    return { platform: 'WEAPP',
      dial: phoneNumber => submit('makePhoneCall', { phoneNumber }),
      async readClipboard(){
        const result=await native<{data?:unknown}>(host,'getClipboardData',{},{timeoutMs:30000})
        if(typeof result.data!=='string')throw new NativeIssue('execution_failed')
        return result.data
      },
      copy: data => submit('setClipboardData', { data }),
      shareFile: file => submit('shareFileMessage', {
        filePath: localPath(file, 'WEAPP'), ...(typeof file === 'string' ? {} : { fileName: file.name }),
      }),
    }
  }
  if (typeof window === 'undefined' || typeof document === 'undefined') return { platform: 'UNKNOWN' }
  return { platform: 'H5',
    async dial(number) { gesture(); window.location.assign('tel:' + number) },
    async readClipboard(){
      if(!window.isSecureContext||!navigator.clipboard?.readText)throw new NativeIssue('unsupported')
      gesture();return navigator.clipboard.readText()
    },
    async copy(text) {
      if (!window.isSecureContext || !navigator.clipboard?.writeText) throw new NativeIssue('unsupported')
      gesture(); await navigator.clipboard.writeText(text)
    },
    async shareText(text) {
      if (!window.isSecureContext || typeof navigator.share !== 'function') throw new NativeIssue('unsupported')
      gesture(); await navigator.share({ text })
    },
    async shareFile(file) {
      if (!window.isSecureContext || typeof navigator.share !== 'function' ||
          typeof navigator.canShare !== 'function' || typeof File === 'undefined') throw new NativeIssue('unsupported')
      if (typeof file === 'string' || !(file.blob instanceof Blob))
        throw new NativeIssue('execution_failed', '网页分享需要用户选取的文件对象，而不是路径。')
      gesture()
      const data = { files: [new File([file.blob], file.name, { type: file.blob.type })] }
      if (!navigator.canShare(data)) throw new NativeIssue('unsupported')
      await navigator.share(data)
    },
  }
}
export const { phone, clipboard, share } = makeActions(current)

/** 非原生端使用平台 API；不绑定 Expo 依赖。 */
export function setNativeActionHosts(_hosts: NativeActionHosts = {}) {
  return capabilityFailure<void>('system.actions.bind', wechat().platform, 'unsupported', '只有原生宿主需要绑定 Expo 模块。')
}

/** 网页只读公开的减少动效媒体查询；微信和无页面环境不假定系统偏好。 */
export const accessibility: Accessibility = {
  async getStatus() {
    const platform = wechat().platform
    if (platform !== 'WEAPP' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
        const normal = window.matchMedia('(prefers-reduced-motion: no-preference)')
        if (reduced.matches || normal.matches)
          return { ok: true, value: {screenReader: null, reduceMotion: reduced.matches} }
      } catch {}
    }
    return capabilityFailure('accessibility.getStatus', platform, 'unsupported', '此平台无法读取系统辅助偏好。')
  },
  async openSettings() {
    return capabilityFailure('accessibility.openSettings', wechat().platform, 'unsupported', '此平台不支持打开系统无障碍设置。')
  },
}
