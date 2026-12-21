import { HttpRequestError, requestIn } from './http/request.ts'
export type ReadOptions = { timeout?: number; signal?: AbortSignal }

/** 保留旧 GET 的正文和 AbortError 约定；使用与通用请求相同的浏览器传输。 */
export async function getBrowserJson<T>(url: string, options: ReadOptions = {}, fetcher: typeof fetch = globalThis.fetch): Promise<T> {
  try {
    const response = await requestIn<T>('h5', undefined, url, options, fetcher)
    if (response.data === undefined) throw new SyntaxError('响应不含 JSON。')
    return response.data
  } catch (e) {
    if (e instanceof HttpRequestError && (e.reason === 'cancelled' || e.reason === 'timeout'))
      throw new DOMException('The request was aborted', 'AbortError')
    throw e
  }
}
