import { getBrowserJson, type ReadOptions } from '../../../src/network/fetch'
export { HttpError } from '../../../src/network/response'
/** 原生 JS 实验复用系统 Fetch 所需的 JSON/取消契约，设备网络/超时另验。 */
export const http = { async get<T>(url: string, options: ReadOptions = {}) {
  if (!/^https:\/\//i.test(url)) throw Error('需要 HTTPS 地址')
  return getBrowserJson<T>(url, options)
} }
