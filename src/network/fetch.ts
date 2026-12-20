import { HttpError } from './response.ts'
export type ReadOptions = { timeout?: number; signal?: AbortSignal }
/** 浏览器直接使用 Fetch：不附带身份凭据，超时/外部取消同时终止传输及响应正文读取。 */
export async function getBrowserJson<T>(url: string, { timeout = 10000, signal }: ReadOptions = {},
    fetcher: typeof fetch = globalThis.fetch): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal?.aborted) abort()
  else signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, timeout)
  try {
    const response = await fetcher(url, {
      method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json' }, signal: controller.signal,
    })
    if (!response.ok) throw new HttpError(response.status)
    return await response.json() as T
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}
