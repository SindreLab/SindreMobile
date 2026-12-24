import { readJsonBody, type ReadOptions } from './fetch.ts'
import { createClient, post, request } from './http/index.native.ts'
import { download, upload } from './transfer/index.native.ts'
import { capabilityFailure, type Result } from '../platform/capability.ts'
import type { NetworkState } from './status.ts'
export { HttpError } from './response.ts'
export { HttpRequestError } from './http/request.ts'
export type { HttpMethod, RequestOptions, HttpResponse, RequestTask } from './http/request.ts'
export type { NetworkState } from './status.ts'

/** RN 使用锁定的 Expo 传输；写入需服务端幂等契约，下载支持私有缓存。 */
export const http = {
  createClient, request, post, upload, download,
  async get<T>(url: string, options: ReadOptions = {}): Promise<T> {
    if (!/^https:\/\//i.test(url)) throw new Error('需要 HTTPS 地址')
    return readJsonBody(request<T>(url, options))
  },
}

/** 仅查询系统连接状态；不会为判断网络可达性访问测试域名或索取网络标识。 */
export const network = {
  async getStatus(): Promise<Result<NetworkState>> {
    type Adapter = { getNetworkStateAsync(): Promise<{ isConnected?: boolean; type?: string }> }
    let source: Adapter
    try { source = require('expo-network') as Adapter } catch {
      return capabilityFailure('network.getStatus', 'NATIVE', 'unsupported','当前宿主未安装可选的 Expo Network，可继续尝试原操作。')
    }
    if (typeof source?.getNetworkStateAsync !== 'function')
      return capabilityFailure('network.getStatus','NATIVE','unsupported','此宿主无法读取连接状态。')
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const result = await Promise.race([source.getNetworkStateAsync(), new Promise<undefined>(resolve => {
        timer = setTimeout(() => resolve(undefined), 1800)
      })])
      if (!result) return capabilityFailure('network.getStatus','NATIVE','unavailable','系统未及时返回连接状态。')
      const value = result.type === 'UNKNOWN' ? 'unknown' : result.isConnected === true ? 'online'
        : result.isConnected === false || result.type === 'NONE' ? 'offline' : 'unknown'
      return { ok:true, value }
    } catch {
      return capabilityFailure('network.getStatus','NATIVE','execution_failed','暂时无法读取连接状态，可继续尝试原操作。')
    } finally { clearTimeout(timer) }
  },
}
export { createClient }

export {websocket,tcp,udp,setStreamHost,createStreams} from './streams.ts'
export {mqtt,setMQTTConnect} from './mqtt.ts'

export {createNativeSocketHost,createSSEHost} from './sdk-hosts.ts'

import {sse as readSSE} from './streams.ts'
import {createSSEPOST} from './streaming-post.ts'
export {setEventSourceParser} from './streaming-post.ts'
export {webrtc} from './webrtc.ts'
import {loadExpoFetch} from './http/expo-fetch.ts'
const posting=createSSEPOST({platform:'RN',fetcher:loadExpoFetch,native:true})
export const sse={...readSSE,...posting}
