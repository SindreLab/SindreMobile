import { download, upload } from './transfer'
import Taro from '@tarojs/taro'
import { getBrowserJson, type ReadOptions } from './fetch'
import { createClient, request, post } from './http'
import { unwrap } from './response'
export { HttpError } from './response'
export { network, type NetworkState } from './status'

/** 最简用法：http.get<T>(httpsURL)。可传 timeout 与 signal；不后台发送凭证，不默认重试。 */
export const http = {
  upload, download,
  async get<T>(url: string, options: ReadOptions = {}): Promise<T> {
    if (!/^https:\/\//i.test(url)) throw new Error('需要 HTTPS 地址')
    if (process.env.TARO_ENV === 'h5') return getBrowserJson<T>(url, options)
    const { timeout = 10000, signal } = options
    if (signal?.aborted) throw new Error('请求已取消')
    const task = Taro.request<T>({ url, method: 'GET', timeout })
    const abort = () => { task.abort() }
    signal?.addEventListener('abort', abort, { once: true })
    try { return unwrap(await task) }
    finally { signal?.removeEventListener('abort', abort) }
  },
  createClient, request, post,
}

export { HttpRequestError } from './http/request'
export type { HttpMethod, RequestOptions, HttpResponse, RequestTask } from './http/request'

export { createClient }

export {websocket,tcp,udp,setStreamHost,createStreams} from './streams.ts'
export {mqtt,setMQTTConnect} from './mqtt.ts'

export {createNativeSocketHost,createSSEHost} from './sdk-hosts.ts'

import {sse as readSSE} from './streams.ts'
import {createSSEPOST} from './streaming-post.ts'
export {setEventSourceParser} from './streaming-post.ts'
export {webrtc} from './webrtc.ts'
const posting=createSSEPOST({platform:process.env.TARO_ENV==='h5'?'H5':'WEAPP',fetcher:()=>process.env.TARO_ENV==='h5'&&typeof fetch==='function'?fetch:undefined})
export const sse={...readSSE,...posting}
