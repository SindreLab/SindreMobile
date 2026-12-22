import { capabilityFailure } from '../../platform/capability.ts'
import type { MobileFile } from './picker.ts'
export type { MobileFile } from './picker.ts'

/** 原生宿主尚未接文件选择器；安全导入并返回可用于业务降级的原因，不触发授权。 */
export const file = {
  async pick() {
    return capabilityFailure<MobileFile>('file.pick', 'RN', 'unsupported', '原生端暂不支持选文件，可在网页端选择。')
  },
}
