import { getBrowserJson, type ReadOptions } from './fetch.ts'
import { capabilityFailure } from '../platform/capability.ts'
export { HttpError } from './response.ts'

/** RN 使用平台 Fetch，与 H5 共用 HTTPS、超时、取消及 HTTP 错误契约。 */
export const http = {
  async get<T>(url: string, options: ReadOptions = {}): Promise<T> {
    if (!/^https:\/\//i.test(url)) throw new Error('需要 HTTPS 地址')
    return getBrowserJson<T>(url, options)
  },
}

/** 配合设备连接状态的共享导出；不把未接系统适配误报为离线，也不阻止请求。 */
export const network = {
  async getStatus() {
    return capabilityFailure<never>('network.getStatus', 'NATIVE', 'unsupported',
      '此平台不能读取网络状态，仍可尝试原操作。')
  },
}
