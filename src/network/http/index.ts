import { download, upload } from '../transfer/index'
import { makeClientEntry } from './client.ts'
import Taro from '@tarojs/taro'
import { makeHttpMethods } from './request.ts'
export { HttpRequestError } from './request.ts'
export type { HttpMethod, RequestOptions, HttpResponse, RequestTask } from './request.ts'

export const { request, post } = makeHttpMethods(() => process.env.TARO_ENV, Taro)

export type { HttpClientOptions } from './client.ts'
/** 例：http.createClient('https://example.com/api/').get('/orders')，不使用全局认证或拦截器。 */
export const createClient = makeClientEntry(request, { upload, download })
