import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'

/** 设备报告的连接状态；online 不代表互联网或某个服务可达。 */
export type NetworkState = 'online' | 'offline' | 'unknown'
type StatusResult = Result<NetworkState>
type MiniRuntime = { getNetworkType?: (opts: {
  success: (value: { networkType?: string }) => void; fail: (cause: unknown) => void
}) => void }
declare const wx: MiniRuntime | undefined
const fail = (platform: string, reason: Reason): StatusResult =>
  capabilityFailure('network.getStatus', platform, reason, reason === 'unsupported' ?
    '此平台不能读取网络状态，仍可尝试原操作。' : '暂时无法读取网络状态，仍可尝试原操作。')
const ok = (value: NetworkState): StatusResult => ({ ok: true, value })
function classify(cause: unknown): Reason {
  // 原生报告只做类别判定，不回传、不记录错误原文或设备信息。
  if (cause && typeof cause === 'object') {
    if ('name' in cause && (cause.name === 'NotAllowedError' || cause.name === 'SecurityError')) return 'permission_denied'
    if ('errMsg' in cause && typeof cause.errMsg === 'string' && /auth(?:orize)? (?:deny|denied)|permission denied/i.test(cause.errMsg)) return 'permission_denied'
  }
  return 'execution_failed'
}
function browserStatus(): StatusResult {
  try {
    if (typeof navigator === 'undefined' || !('onLine' in navigator)) return fail('H5', 'unsupported')
    const online = navigator.onLine
    return typeof online === 'boolean' ? ok(online ? 'online' : 'offline') : fail('H5', 'unavailable')
  } catch (cause) { return fail('H5', classify(cause)) }
}
function miniStatus(runtime: MiniRuntime | undefined): Promise<StatusResult> {
  return new Promise(resolve => {
    let settled = false
    // 某些宿主可能不回调。只结束本地等待，不启动网络、监听器或授权流程。
    const timer = setTimeout(() => rejectWith('unavailable'), 1800)
    const finish = (result: StatusResult) => { if (!settled) { settled = true; clearTimeout(timer); resolve(result) } }
    function rejectWith(reason: Reason) { if (!settled) finish(fail('WEAPP', reason)) }
    try {
      if (!runtime || typeof runtime.getNetworkType !== 'function') { rejectWith('unsupported'); return }
      runtime.getNetworkType({
        success(reply) {
          if (settled) return
          const type = reply?.networkType
          if (typeof type !== 'string' || !type) { rejectWith('execution_failed'); return }
          // 仅使用官方已知类型；新增或未知类型不能判为断网，也不暴露网络细节。
          finish(ok(type === 'none' ? 'offline' : /^(wifi|[2-5]g)$/.test(type) ? 'online' : 'unknown'))
        },
        fail(cause) { if (!settled) rejectWith(classify(cause)) },
      })
    } catch (cause) { if (!settled) rejectWith(classify(cause)) }
  })
}
/** 例：const state = await network.getStatus()；只读系统提示，不决定请求是否应该执行。 */
export const network = {
  async getStatus(): Promise<StatusResult> {
    if (process.env.TARO_ENV === 'h5') return browserStatus()
    if (process.env.TARO_ENV === 'weapp') return miniStatus(typeof wx === 'undefined' ? undefined : wx)
    return fail('UNKNOWN', 'unsupported')
  },
}
