import { getBrowserJson, type ReadOptions } from './fetch'
export { HttpError } from './response'

/** RN 使用平台 Fetch，与 H5 共用 HTTPS、超时、取消及 HTTP 错误契约。 */
export const http = {
  async get<T>(url: string, options: ReadOptions = {}): Promise<T> {
    if (!/^https:\/\//i.test(url)) throw new Error('需要 HTTPS 地址')
    return getBrowserJson<T>(url, options)
  },
}
