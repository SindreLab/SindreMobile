import { checkedText, NativeIssue, optional } from '../../platform/wechat.ts'
import type { MobileFile } from '../../storage/file/reference.ts'
export type SharedFile = MobileFile | string
export type NativeActionHosts = {
  clipboard?: { setStringAsync(text: string): Promise<boolean>; getStringAsync?():Promise<string> }
  sharing?: { isAvailableAsync(): Promise<boolean>; shareAsync(uri: string): Promise<void> }
}
export type ActionHost = {
  platform: string
  dial?(number: string): Promise<void>
  copy?(text: string): Promise<void>
  readClipboard?(): Promise<string>
  shareText?(text: string): Promise<void>
  shareFile?(file: SharedFile): Promise<void>
}

export function localPath(file: SharedFile, kind: 'WEAPP' | 'NATIVE') {
  const path = typeof file === 'string' ? file : file?.path
  const pattern = kind === 'WEAPP' ? /^(?:wxfile:\/\/|https?:\/\/(?:tmp|usr)\/)/i : /^file:\/\/\/(?!\/)/i
  if (typeof path !== 'string' || !pattern.test(path) || /[\x00-\x1f\x7f]/.test(path))
    throw new NativeIssue('execution_failed', '请传入本平台选取的本地文件，不支持网络地址。')
  return path
}

export function makeActions(current: () => ActionHost) {
  let busy = false
  const present = async (open: () => Promise<void>) => {
    if (busy) throw new NativeIssue('unavailable', '已有系统操作正在进行。')
    busy = true
    try { await open() } finally { busy = false }
  }
  return {
    phone: {
      /** 用户点击后打开系统拨号处理程序；成功不等于已经通话。 */
      call(input: string) {
        const host = current()
        return optional('phone.call', host, async () => {
          const number = typeof input === 'string' ? input.replace(/[ ()-]/g, '') : ''
          if (!/^\+?\d{3,15}$/.test(number)) throw new NativeIssue('execution_failed', '请输入普通电话号码（可带国家区号）。')
          if (!host.dial) throw new NativeIssue('unsupported')
          await present(() => host.dial!(number))
        })
      },
    },
    clipboard: {
      /** 只在用户主动点击「读取剪贴板」时调用一次；不监控变化、不写回、不自动共享。 */
      read() {
        const host=current()
        return optional('clipboard.read',host,async()=>{
          if(!host.readClipboard)throw new NativeIssue('unsupported')
          const value=await host.readClipboard()
          if(typeof value!=='string')throw new NativeIssue('execution_failed')
          return value
        })
      },
      /** 用户点击后复制文本，只写不读；允许显式复制空文本。 */
      copy(text: string) {
        const host = current()
        return optional('clipboard.copy', host, async () => {
          if (typeof text !== 'string') throw new NativeIssue('execution_failed', '请提供要复制的文本。')
          if (!host.copy) throw new NativeIssue('unsupported')
          await host.copy(text)
        })
      },
    },
    share: {
      /** 打开系统分享面板，不承诺接收方已收到。 */
      text(text: string) {
        const host = current()
        return optional('share.text', host, async () => {
          checkedText(text, '请输入要分享的文本。')
          if (!host.shareText) throw new NativeIssue('unsupported')
          await present(() => host.shareText!(text))
        })
      },
      /** 分享 file.pick() 的结果或平台本地路径。不会读取远程 URL 或上传。 */
      file(file: SharedFile) {
        const host = current()
        return optional('share.file', host, async () => {
          if (!host.shareFile) throw new NativeIssue('unsupported')
          if (!file || (typeof file !== 'string' && (typeof file.name !== 'string' || !file.name ||
              /[\\/\x00-\x1f\x7f]/.test(file.name))))
            throw new NativeIssue('execution_failed', '请提供本地文件及有效文件名。')
          await present(() => host.shareFile!(file))
        })
      },
    },
  }
}

export type NativeSystem = {
  AppState?: { currentState: string | null }
  Linking: { openURL(url: string): Promise<unknown> }
  Share: { share(content: { message: string }): Promise<{ action: string }>; sharedAction: string; dismissedAction: string }
}

/** 仅在点击拨号/系统分享时才读取 RN 内置模块；缺少可选 Expo 模块不会阻碍启动。 */
export function nativeActions(system: () => NativeSystem, optionalHosts: () => NativeActionHosts) {
  return makeActions((): ActionHost => {
    const { sharing, clipboard } = optionalHosts()
    return { platform: 'NATIVE',
      async dial(number) { await system().Linking.openURL('tel:' + number) },
      async shareText(text) {
        const api = system().Share
        const response = await api.share({ message: text })
        if (response?.action === api.dismissedAction) throw new NativeIssue('cancelled')
        if (response?.action !== api.sharedAction) throw new NativeIssue('unavailable')
      },
      readClipboard: typeof clipboard?.getStringAsync==='function' ? async()=>{
        if(system().AppState?.currentState!=='active')throw new NativeIssue('unavailable','请在前台点击读取剪贴板。')
        return clipboard.getStringAsync!()
      }:undefined,
      copy: clipboard ? async text => {
        if (!(await clipboard.setStringAsync(text))) throw new NativeIssue('execution_failed')
      } : undefined,
      shareFile: sharing ? async file => {
        const uri = localPath(file, 'NATIVE')
        if (!(await sharing.isAvailableAsync())) throw new NativeIssue('unsupported')
        await sharing.shareAsync(uri)
      } : undefined,
    }
  })
}
