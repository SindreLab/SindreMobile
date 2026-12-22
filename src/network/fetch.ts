import { HttpRequestError, requestIn, type HttpResponse } from './http/request.ts'
export type ReadOptions = { timeout?: number; signal?: AbortSignal }

export async function readJsonBody<T>(flight: Promise<HttpResponse<T>>): Promise<T> {
  try {
    const response = await flight
    if (response.data === undefined) throw new SyntaxError('响应不含 JSON。')
    return response.data
  } catch (e) {
    if (e instanceof HttpRequestError && (e.reason === 'cancelled' || e.reason === 'timeout'))
      throw new DOMException('The request was aborted', 'AbortError')
    throw e
  }
}

/** 旧浏览器 GET 返回 JSON 正文，取消和超时仍为 AbortError。 */
export function getBrowserJson<T>(url: string, options: ReadOptions = {}, fetcher: typeof fetch = globalThis.fetch): Promise<T> {
  return readJsonBody(requestIn<T>('h5', undefined, url, options, fetcher))
}
