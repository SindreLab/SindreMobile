import { download, upload } from '../transfer/index.native.ts'
import { makeClientEntry } from './client.ts'
import { loadExpoFetch } from './expo-fetch.ts'
import { makeHttpMethods } from './request.ts'
export { HttpRequestError } from './request.ts'
export type { HttpMethod, RequestOptions, HttpResponse, RequestTask } from './request.ts'

/** 使用锁定的 Expo 传输；原生写入需显式提供服务端约定的幂等键。 */
export const { request, post } = makeHttpMethods(() => 'rn', undefined, loadExpoFetch)

export type { HttpClientOptions } from './client.ts'
/** 例：http.createClient('https://example.com/api/').get('/orders')，不使用全局认证或拦截器。 */
export const createClient = makeClientEntry(request, { upload, download }, true)
