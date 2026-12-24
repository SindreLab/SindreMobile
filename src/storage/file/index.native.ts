import {fileActions} from './actions.native.ts'
export {setZIPCodec} from './operations.ts'
export type {ArchiveEntry,ZIPCodec} from './operations.ts'
import { capabilityFailure, type Reason, type Result } from '../../platform/capability.ts'
import { grantFile, loadExpoFiles } from './expo-files.ts'
import type { MobileFile } from './picker.ts'
export type { MobileFile } from './picker.ts'

const messages: Record<Reason, string> = {
  unsupported: '当前原生宿主不支持选择文件，可在网页端选择。',
  cancelled: '已取消选择文件。',
  permission_denied: '没有读取所选文件的权限。',
  unavailable: '请回到应用前台，结束已有选择后再试。',
  execution_failed: '未能取得所选文件，请重试。',
}
const fail = (reason: Reason) => capabilityFailure<MobileFile>('file.pick', 'RN', reason, messages[reason])
let picking = false

/** 仅由点击触发系统单选；返回系统授予的临时引用，不上传、不枚举目录。 */
export const file = { ...fileActions,
  async pick(): Promise<Result<MobileFile>> {
    if (picking) return fail('unavailable')
    const fs = loadExpoFiles()
    if (!fs) return fail('unsupported')
    picking = true
    try {
      // 58.0.18 的对象重载将所有异常转成 canceled；公开双参数重载保留取消、权限和运行异常区别。
      const picked = await fs.File.pickFileAsync(undefined, '*/*')
      if (!picked || typeof picked.uri !== 'string' || !/^(?:file|content):\/\//i.test(picked.uri))
        return fail('execution_failed')
      const name = picked.name
      if (typeof name !== 'string' || !name || /[\\/\u0000-\u001f\u007f]/.test(name)) return fail('execution_failed')
      const value: MobileFile = { name, path: picked.uri }
      // 某些文档提供程序不报告大小；不能为了这个可选字段读取整个文件。
      try {
        const size = picked.size
        if (typeof size === 'number' && Number.isSafeInteger(size) && size >= 0) value.size = size
      } catch { /* 仍返回有效引用 */ }
      return { ok: true, value: grantFile(value, picked) }
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
      if (code === 'ERR_PICKER_CANCELLED' || code === 'ERR_FILE_PICKING_CANCELLED') return fail('cancelled')
      if (code === 'ERR_INVALID_PERMISSION' || code === 'ERR_MISSING_PERMISSION') return fail('permission_denied')
      if (code === 'ERR_PICKING_IN_PROGRESS' || code === 'ERR_MISSING_VIEW_CONTROLLER' || code === 'ERR_MISSING_APP_CONTEXT')
        return fail('unavailable')
      return fail('execution_failed')
    } finally { picking = false }
  },
}

export {pdf,setPDFViewer} from './pdf.native.ts'
