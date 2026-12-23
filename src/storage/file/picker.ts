import type Taro from '@tarojs/taro'
import { chooseBrowserFile } from './browser.ts'
import { capabilityFailure, type Reason, type Result } from '../../platform/capability.ts'

import type { MobileFile } from './reference.ts'
export type { MobileFile } from './reference.ts'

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
    try {
      const selected = await chooseBrowserFile()
      return { ok:true, value:{ name:selected.name, size:selected.size, blob:selected } }
    } catch (e) {
      const name = e && typeof e === 'object' && 'name' in e ? e.name : ''
      return failure('H5', name === 'AbortError' ? 'cancelled' : name === 'NotSupportedError' ? 'unsupported' : 'unavailable')
    }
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
