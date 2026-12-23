import { HttpError, validOperationKey } from '../response.ts'
import { HttpRequestError, type HttpMethod, type HttpResponse, type RequestOptions, type RequestTask } from './request.ts'

type Send = <T>(url: string, options?: RequestOptions) => RequestTask<HttpResponse<T>>
type HeaderMap = Record<string, string>
export type HttpClientOptions = {
  /** 同一实例只连同一业务地址。返回裸 Bearer 凭据；不在客户端缓存或记录凭据。 */
  auth?: { token(): string | undefined | Promise<string | undefined>; refresh?(signal?: AbortSignal): Promise<void> }
  headers?: HeaderMap
  /** 每个逻辑操作调用一次，无权更改目标或正文。 */
  before?(request: { method: HttpMethod }): void | HeaderMap | Promise<void | HeaderMap>
  /** 每个逻辑操作最终只通知一次；不包含 URL、请求头、正文或异常原文。 */
  after?(outcome: { method: HttpMethod; attempts: number; status?: number; ok: boolean; ms: number }): void
  /** 默认不重试；只允许 0–2 次，仅对安全方法或带业务幂等键的写入生效。 */
  retries?: 0 | 1 | 2
}
const invalid = () => new HttpRequestError('invalid_input')
const safe = (method: HttpMethod) => ['GET','HEAD','OPTIONS'].includes(method)
function trustedBase(base: string) {
  if (typeof base !== 'string' || !/^https:\/\/[^/?#@\\\s]+(?:\/[^?#\\\s]*)?$/i.test(base)
    || /[\u0000-\u001f\u007f]/.test(base)) throw invalid()
  return base.replace(/\/+$/, '') + '/'
}
function endpoint(base: string, path: string) {
  if (typeof path !== 'string' || !path || /^[a-z][a-z\d+.-]*:|^\/\//i.test(path)
    || /[\\#\s\u0000-\u001f\u007f]/.test(path)) throw invalid()
  const parts = path.split('?',1)[0].split('/')
  for (const part of parts) {
    let decoded: string
    try { decoded = decodeURIComponent(part) } catch { throw invalid() }
    if (decoded === '.' || decoded === '..' || /[\\/\u0000-\u001f\u007f]/.test(decoded)) throw invalid()
  }
  return base + path.replace(/^\//,'')
}

/** 为一个受信业务地址创建客户端。隔离认证刷新、拦截器与重试，不改全局配置。 */
export function clientFor(send: Send, baseUrl: string, config: HttpClientOptions = {}, native = false) {
  const base = trustedBase(baseUrl), retries = config.retries ?? 0
  if (![0,1,2].includes(retries)) throw invalid()
  let generation = 0, refreshing: Promise<void> | undefined
  function fresh(seen: number) {
    if (seen !== generation) return Promise.resolve()
    if (!refreshing) {
      // 一次刷新不依赖首个调用的取消；失联的刷新也不能永久锁住整个实例。
      const aborter = typeof AbortController === 'undefined' ? undefined : new AbortController()
      let timer: ReturnType<typeof setTimeout>
      const bounded = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { aborter?.abort(); reject(new HttpRequestError('timeout')) }, 10000)
      })
      refreshing = Promise.race([Promise.resolve().then(() => config.auth!.refresh!(aborter?.signal)), bounded])
        .then(() => { generation++ }).finally(() => { clearTimeout(timer); refreshing = undefined })
    }
    return refreshing
  }
  function request<T = unknown>(path: string, options: RequestOptions = {}): RequestTask<HttpResponse<T>> {
    let cancel = () => {}
    const task = new Promise<HttpResponse<T>>((resolve, reject) => {
      const url = endpoint(base,path), method = options.method ?? 'GET', timeout = options.timeout ?? 10000
      if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2147483647) throw invalid()
      if (!['GET','HEAD','OPTIONS','POST','PUT','PATCH','DELETE'].includes(method)) throw invalid()
      if (native && !safe(method) && options.idempotencyKey === undefined) throw new HttpRequestError('unsupported_method')
      if (options.idempotencyKey !== undefined && (safe(method) || !validOperationKey(options.idempotencyKey))) throw invalid()
      if (options.signal?.aborted) throw new HttpRequestError('cancelled')
      const started = Date.now(), deadline = started+timeout
      let done = false, active: RequestTask<HttpResponse<T>> | undefined, attempts=0
      const notify = (ok: boolean, status?: number) => {
        try { config.after?.({method,attempts,ok,status,ms:Date.now()-started}) } catch { /* 观察者不改变业务结果。 */ }
      }
      const end = () => { done=true;clearTimeout(timer);options.signal?.removeEventListener('abort',cancel);cancel=()=>{} }
      const fail = (error: unknown) => { if (!done) {end();notify(false,error instanceof HttpError?error.status:undefined);reject(error)} }
      const stop = (reason:'cancelled'|'timeout') => { if (!done) {active?.cancel();fail(new HttpRequestError(reason))} }
      cancel = () => stop('cancelled')
      const timer = setTimeout(()=>stop('timeout'),timeout)
      options.signal?.addEventListener('abort',cancel,{once:true})
      void (async () => {
        const retryable = safe(method) || validOperationKey(options.idempotencyKey)
        let json: unknown = options.json
        if (json !== undefined) { try { json=JSON.parse(JSON.stringify(json)) } catch { throw invalid() } }
        let extra: void | HeaderMap
        try { extra = await config.before?.({method}) } catch { throw invalid() }
        const headers: HeaderMap = Object.assign(Object.create(null),config.headers,extra,options.headers)
        if (config.auth && Object.keys(headers).some(k=>k.toLowerCase()==='authorization')) throw invalid()
        let retried=0, refreshed=false
        while (!done) {
          const current=generation
          let token: string | undefined
          try { token = await config.auth?.token() } catch { throw new HttpRequestError('network') }
          if (done) return
          const left=deadline-Date.now()
          if (left<=0) { stop('timeout');return }
          if (token !== undefined && (typeof token!=='string' || !token || /[\r\n\u0000]/.test(token))) throw invalid()
          const resolvedHeaders = token === undefined ? headers : {...headers,Authorization:'Bearer '+token}
          try {
            attempts++
            active = send<T>(url,{...options,method,headers:resolvedHeaders,json,timeout:left,redirect:'error'})
            const result = await active
            if (!done) {end();notify(true,result.status);resolve(result)}
            return
          } catch (error) {
            active=undefined
            if (done) return
            if (retryable && !refreshed && error instanceof HttpError && error.status===401 && config.auth?.refresh) {
              refreshed=true
              try { await fresh(current) } catch { throw error }
              continue
            }
            const transient = error instanceof HttpError ? [502,503,504].includes(error.status)
              : error instanceof HttpRequestError && error.reason==='network'
            if (retryable && transient && retried<retries) {retried++;continue}
            throw error
          }
        }
      })().catch(fail)
    })
    return Object.assign(task,{cancel:()=>cancel()})
  }
  return {
    request,
    async get<T = unknown>(path: string, options: Omit<RequestOptions,'method'|'json'>={}) {
      return (await request<T>(path,{...options,method:'GET'})).data
    },
    async post<T = unknown>(path: string, json: unknown, options: Omit<RequestOptions,'method'|'json'>={}) {
      return (await request<T>(path,{...options,method:'POST',json})).data
    },
  }
}
