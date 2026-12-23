import { readJsonBody, type ReadOptions } from './fetch.ts'
import { createClient, post, request } from './http/index.native.ts'
import { download, upload } from './transfer/index.native.ts'
import { capabilityFailure } from '../platform/capability.ts'
export { HttpError } from './response.ts'
export { HttpRequestError } from './http/request.ts'
export type { HttpMethod, RequestOptions, HttpResponse, RequestTask } from './http/request.ts'
export type { NetworkState } from './status.ts'

/** RN 使用锁定的 Expo 传输；写入需服务端幂等契约，下载支持私有缓存。 */
export const http = {
  createClient, request, post, upload, download,
  async get<T>(url: string, options: ReadOptions = {}): Promise<T> {
    if (!/^https:\/\//i.test(url)) throw new Error('需要 HTTPS 地址')
    return readJsonBody(request<T>(url, options))
  },
}

/** 配合设备连接状态的共享导出；不把未接系统适配误报为离线，也不阻止请求。 */
export const network = {
  async getStatus() {
    return capabilityFailure<never>('network.getStatus', 'NATIVE', 'unsupported',
      '此平台不能读取网络状态，仍可尝试原操作。')
  },
}
