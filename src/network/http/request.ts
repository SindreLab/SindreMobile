import type Taro from '@tarojs/taro'
import { HttpError, unwrap, validOperationKey } from '../response.ts'

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'
export type RequestOptions = {
  /** 仅用于已按此键去重的服务端。同一业务操作（含重试）沿用同一键。 */
  idempotencyKey?: string
  method?: HttpMethod
  json?: unknown
  headers?: Record<string, string>
  timeout?: number
  signal?: AbortSignal
  /** 不跟随跳转（支持的 fetch 宿主）；微信需业务使用最终合法域名。 */
  redirect?: 'error'
  responseType?: 'json' | 'text'
}
export type HttpResponse<T> = { status: number; headers: Record<string, string>; data: T | undefined }
export type RequestTask<T> = Promise<T> & { cancel(): void }
type Host = Pick<typeof Taro, 'request'>
const messages = {
  invalid_input: '请检查 HTTPS 地址、请求参数和 JSON 正文。',
  unsupported_method: '此平台的公开接口不支持该请求方法。',
  unsupported_platform: '此平台尚无通用 HTTP 适配。',
  cancelled: '请求已取消。', timeout: '请求已超时。', network: '网络请求失败。',
} as const
export class HttpRequestError extends Error {
  readonly reason: keyof typeof messages
  constructor(reason: keyof typeof messages) { super(messages[reason]); this.name = 'HttpRequestError'; this.reason = reason }
}
const invalid = () => new HttpRequestError('invalid_input')
const methods: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']

/** 两端只接受显式 JSON 写入。正文仅编码一次，小程序与浏览器发送同一串内容。 */
function prepare(url: string, options: RequestOptions, native = false) {
  const { method = 'GET', timeout = 10000, responseType = 'json' } = options
  const host = typeof url === 'string' && /^https:\/\/([^/?#]+)/i.exec(url)?.[1]
  if (!host || host.includes('@') || /[\\\s\u0000-\u001f\u007f]/.test(url) || !methods.includes(method)
    || (options.redirect !== undefined && options.redirect !== 'error') || (responseType !== 'json' && responseType !== 'text') || !Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2147483647) throw invalid()
  const write = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)
  const key = options.idempotencyKey
  if (key !== undefined && (!write || !validOperationKey(key))) throw invalid()
  // Expo / OkHttp 可能重放写入；只有调用方明确指定服务端幂等契约才能启用，不先读取正文。
  if (native && write && key === undefined) throw new HttpRequestError('unsupported_method')
  const headers: Record<string, string> = Object.create(null)
  for (const [key, v] of Object.entries(options.headers ?? {})) {
    const k = key.toLowerCase()
    if (!/^[!#$%&'*+.^_|\x60~0-9A-Za-z-]+$/.test(k) || typeof v !== 'string' || /[\r\n\u0000]/.test(v)
      || k === 'cookie' || k === 'set-cookie' || k === 'host' || k === 'content-length' || k === 'referer' || k in headers) throw invalid()
    if (native && ['x-http-method', 'x-http-method-override', 'x-method-override'].includes(k)) throw invalid()
    headers[k] = v
  }
  if (key !== undefined) {
    if ('idempotency-key' in headers) throw invalid()
    headers['idempotency-key'] = key
  }
  headers.accept ??= responseType === 'text' ? 'text/plain, */*' : 'application/json'
  let body: string | undefined
  if (options.json !== undefined) {
    if (method === 'GET' || method === 'HEAD' || (native && method === 'OPTIONS')) throw invalid()
    try { body = JSON.stringify(options.json) } catch { throw invalid() }
    if (body === undefined) throw invalid()
    headers['content-type'] ??= 'application/json'
  }
  return { method, timeout, responseType, headers, body, noRedirect: options.redirect === 'error' }
}
type Plan = ReturnType<typeof prepare>
type Wire = { status: number; headers: Record<string, string>; text: string }
function normalizeHeaders(entries: Record<string, unknown>) {
  const headers: Record<string, string> = Object.create(null)
  for (const [k, v] of Object.entries(entries)) {
    const key = k.toLowerCase()
    if (key !== 'set-cookie' && key !== 'set-cookie2' && typeof v === 'string') headers[key] = v
  }
  return headers
}
function getFetchResponse(url: string, plan: Plan, fetcher: typeof fetch, native = false) {
  if (typeof fetcher !== 'function' || typeof AbortController === 'undefined') throw new HttpRequestError('unsupported_platform')
  const ctrl = new AbortController()
  const result = fetcher(url, { method: plan.method, headers: plan.headers, body: plan.body, signal: ctrl.signal,
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: !native && !plan.noRedirect && !('authorization' in plan.headers) && ['GET', 'HEAD'].includes(plan.method) ? 'follow' : 'error' })
    .then(async r => {
      if (native && r.redirected) throw new HttpRequestError('network')
      if (!r.ok) throw new HttpError(r.status)
      const headers: Record<string, string> = Object.create(null)
      r.headers.forEach((v, k) => { headers[k] = v })
      return { status: r.status, headers: normalizeHeaders(headers), text: plan.method === 'HEAD' || r.status === 204 || r.status === 205 ? '' : await r.text() }
    })
  return { result, abort: () => ctrl.abort() }
}
function weapp(url: string, plan: Plan, api?: Host) {
  if (!api || typeof api.request !== 'function') throw new HttpRequestError('unsupported_platform')
  // 微信官方 RequestOption 未列出 PATCH；不偷偷换成 POST，也不发送方法覆盖头。
  if (plan.method === 'PATCH') throw new HttpRequestError('unsupported_method')
  const task = api.request<string>({ url, method: plan.method, header: plan.headers, data: plan.body,
    timeout: plan.timeout, dataType: 'text', responseType: 'text' })
  const result = task.then(r => ({ status: r.statusCode, headers: normalizeHeaders(r.header ?? {}),
    text: unwrap({ statusCode: r.statusCode, data: r.data }) }))
  return { result, abort: () => task.abort() }
}
function decode<T>(result: Wire, plan: Plan): HttpResponse<T> {
  const { status, headers, text } = result
  if (plan.method === 'HEAD' || status === 204 || status === 205) return { status, headers, data: undefined }
  if (typeof text !== 'string') throw new SyntaxError('响应不是预期的文本。')
  if (plan.responseType === 'text') return { status, headers, data: text as T }
  try { return { status, headers, data: JSON.parse(text) as T } }
  catch { throw new SyntaxError('响应不是有效的 JSON。') }
}
/** SDK 仅发起一次请求；底层重放由服务端幂等契约处理。提交后取消只终止客户端等待，不能回滚服务端已执行的写入。 */
export function requestIn<T>(platform: string | undefined, api: Host | undefined, url: string, options: RequestOptions = {},
  fetcher?: typeof fetch): RequestTask<HttpResponse<T>> {
  let cancel = () => {}
  const promise = new Promise<HttpResponse<T>>((resolve, reject) => {
    if (platform === 'rn' && !fetcher) throw new HttpRequestError('unsupported_platform')
    const plan = prepare(url, options, platform === 'rn')
    if (options.signal?.aborted) throw new HttpRequestError('cancelled')
    let settled = false, abort: (() => void) | undefined, timer: ReturnType<typeof setTimeout>
    const clear = () => { settled = true; clearTimeout(timer); options.signal?.removeEventListener('abort', cancel); cancel = () => {} }
    const stop = (reason: 'timeout' | 'cancelled') => {
      if (settled) return
      clear(); try { abort?.() } catch { /* 取消结果不依赖原生任务是否仍然存在。 */ }
      reject(new HttpRequestError(reason))
    }
    cancel = () => stop('cancelled')
    timer = setTimeout(() => stop('timeout'), plan.timeout)
    options.signal?.addEventListener('abort', cancel, { once: true })
    const fail = (e: unknown) => {
      if (settled) return
      clear()
      if (e instanceof HttpRequestError || e instanceof HttpError) { reject(e); return }
      const message = e && typeof e === 'object' && 'errMsg' in e ? String(e.errMsg) : ''
      reject(new HttpRequestError(/timeout|timed out/i.test(message) ? 'timeout' : /abort|cancel/i.test(message) ? 'cancelled' : 'network'))
    }
    try {
      const flight = platform === 'h5' ? getFetchResponse(url, plan, fetcher ?? globalThis.fetch) :
        platform === 'rn' && fetcher ? getFetchResponse(url, plan, fetcher, true) :
        platform === 'weapp' ? weapp(url, plan, api) : undefined
      if (!flight) throw new HttpRequestError('unsupported_platform')
      abort = flight.abort
      if (settled) { flight.result.then(() => {}, () => {}); abort(); return }
      flight.result.then(r => {
        if (settled) return
        clear(); try { resolve(decode<T>(r, plan)) } catch (err) { reject(err) }
      }, fail)
    } catch (e) { fail(e) }
  })
  return Object.assign(promise, { cancel: () => cancel() })
}
/** 为平台入口组合同一套调用签名；选择平台时不预连接，不触发任何业务请求。 */
export function makeHttpMethods(platform: () => string | undefined, api?: Host, loadFetch?: () => typeof fetch | undefined) {
  function request(url: string, options: RequestOptions & { method: 'HEAD' }): RequestTask<HttpResponse<undefined>>
  function request(url: string, options: RequestOptions & { responseType: 'text' }): RequestTask<HttpResponse<string>>
  function request<T = unknown>(url: string, options?: RequestOptions): RequestTask<HttpResponse<T>>
  function request<T = unknown>(url: string, options: RequestOptions = {}) {
    return requestIn<T>(platform(), api, url, options, loadFetch?.())
  }
  return {
    request,
    /** 常用 JSON POST 直接返回正文；要状态、响应头或主动取消时用 request。 */
    async post<T = unknown>(url: string, json: unknown, options: Omit<RequestOptions, 'method' | 'json' | 'responseType'> = {}) {
      return (await request<T>(url, { ...options, method: 'POST', json })).data
    },
  }
}
