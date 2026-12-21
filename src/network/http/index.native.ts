import { makeHttpMethods } from './request.ts'
export { HttpRequestError } from './request.ts'
export type { HttpMethod, RequestOptions, HttpResponse, RequestTask } from './request.ts'

/** RN 写入尚未独立验收；可导入，不加载 Taro，也不暗中发请求。 */
export const { request, post } = makeHttpMethods(() => 'rn')
