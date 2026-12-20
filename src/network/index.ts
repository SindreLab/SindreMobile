import Taro from '@tarojs/taro'
import { unwrap } from './response'
export { HttpError } from './response'

/** 最简用法：http.get<T>(httpsURL)。可传 timeout 与 signal；不后台发送凭证，不默认重试。 */
export const http = {
  async get<T>(url: string, options: { timeout?: number; signal?: AbortSignal } = {}): Promise<T> {
    if (!/^https:\/\//i.test(url)) throw new Error('需要 HTTPS 地址')
    const { timeout = 10000, signal } = options
    if (signal?.aborted) throw new Error('请求已取消')
    const task = Taro.request<T>({ url, method: 'GET', timeout })
    const abort = () => { task.abort() }
    signal?.addEventListener('abort', abort, { once: true })
    try { return unwrap(await task) }
    finally { signal?.removeEventListener('abort', abort) }
  },
}
