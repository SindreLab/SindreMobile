import Taro from '@tarojs/taro'
import { makeHttpMethods } from './request.ts'
export { HttpRequestError } from './request.ts'
export type { HttpMethod, RequestOptions, HttpResponse, RequestTask } from './request.ts'

export const { request, post } = makeHttpMethods(() => process.env.TARO_ENV, Taro)
