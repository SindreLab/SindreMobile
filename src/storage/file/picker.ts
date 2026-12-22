import type Taro from '@tarojs/taro'
import { capabilityFailure, type Reason, type Result } from '../../platform/capability.ts'

/** 上传或下载的单文件引用。微信临时路径和浏览器 Blob 均不会被本库持久化。 */
export type MobileFile = { name: string; size?: number } & (
  | { blob: Blob; path?: never }
  | { path: string; blob?: never }
)

const hints: Record<Reason, string> = {
  cancelled: '已取消选择文件。',
  permission_denied: '未获得选取文件的权限。',
  unsupported: '此平台或版本暂不支持选择文件。',
  unavailable: '请直接点击按钮选择文件。',
  execution_failed: '未能读取所选文件，请重试。',
}

function failure(platform: string, reason: Reason): Result<MobileFile> {
  return capabilityFailure('file.pick', platform, reason, hints[reason])
}

/** 用户手势内打开单文件选择器。选择与上传分离；取消不会发出网络请求。 */
export async function pickFile(platform: string | undefined, api: Pick<typeof Taro, 'chooseMessageFile' | 'canIUse'>): Promise<Result<MobileFile>> {
  if (platform === 'h5') {
    if (typeof document === 'undefined' || !document.body) return failure('H5', 'unsupported')
    const input = document.createElement('input')
    input.type = 'file'
    // 缺少取消事件的旧 WebView 不能可靠结束 Promise，明确降级而不猜测窗口焦点。
    if (!('oncancel' in input)) return failure('H5', 'unsupported')
    if (typeof navigator !== 'undefined' && navigator.userActivation?.isActive === false)
      return failure('H5', 'unavailable')
    return new Promise(resolve => {
      const finish = (result: Result<MobileFile>) => {
        input.onchange = input.oncancel = null
        input.remove()
        resolve(result)
      }
      input.oncancel = () => finish(failure('H5', 'cancelled'))
      input.onchange = () => {
        const selected = input.files?.[0]
        finish(selected ? { ok: true, value: { name: selected.name, size: selected.size, blob: selected } }
          : failure('H5', 'cancelled'))
      }
      input.hidden = true
      try {
        document.body.append(input)
        if (typeof input.showPicker === 'function') input.showPicker()
        else input.click()
      } catch { finish(failure('H5', 'unavailable')) }
    })
  }
  if (platform !== 'weapp') return failure('UNKNOWN', 'unsupported')
  try {
    if (!api.canIUse?.('chooseMessageFile')) return failure('WEAPP', 'unsupported')
    const res = await api.chooseMessageFile({ count: 1, type: 'all' })
    const selected = res.tempFiles?.[0]
    if (!selected?.path || !selected.name) return failure('WEAPP', 'execution_failed')
    return { ok: true, value: { name: selected.name, size: selected.size, path: selected.path } }
  } catch (err) {
    const message = err && typeof err === 'object' && 'errMsg' in err ? String(err.errMsg) : ''
    return failure('WEAPP', /cancel/i.test(message) ? 'cancelled'
      : /auth deny|auth denied|denied|permission/i.test(message) ? 'permission_denied' : 'execution_failed')
  }
}
