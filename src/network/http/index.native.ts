import { loadExpoFetch } from './expo-fetch.ts'
import { makeHttpMethods } from './request.ts'
export { HttpRequestError } from './request.ts'
export type { HttpMethod, RequestOptions, HttpResponse, RequestTask } from './request.ts'

/** 已审核宿主可发受控读取；未安装 Expo 或无法证明无静默重放的写入都在发送前退出。 */
export const { request, post } = makeHttpMethods(() => 'rn', undefined, loadExpoFetch)
