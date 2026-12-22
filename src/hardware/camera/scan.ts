import { capabilityFailure, type Reason, type Result } from '../../platform/capability.ts'

const hints: Record<Reason, string> = {
  unsupported: '此平台暂不支持扫码，可手动输入编号。',
  permission_denied: '未获得相机权限，可手动输入编号。',
  unavailable: '相机当前不可用，可手动输入编号。',
  execution_failed: '扫码未完成，可重试或手动输入。',
  cancelled: '已取消扫码。',
}
export function scanFailure(reason: Reason, platform: string) {
  return capabilityFailure<string>('camera.scanQRCode', platform, reason, hints[reason])
}
function classify(cause: unknown): Reason {
  const text = cause && typeof cause === 'object' && 'errMsg' in cause ? String(cause.errMsg) : ''
  if (/cancel/i.test(text)) return 'cancelled'
  if (/permission|auth deny|auth denied|authorize:fail|auth forbid/i.test(text)) return 'permission_denied'
  if (/unavailable|no camera|camera.*busy/i.test(text)) return 'unavailable'
  return 'execution_failed'
}
/** 不自行请求授权；取消、拒绝、能力缺失各自返回。 */
export async function readQR(platform: string, run?: () => Promise<{ result: string }>): Promise<Result<string>> {
  if (!run) return scanFailure('unsupported', platform)
  try {
    const { result } = await run()
    if (typeof result !== 'string' || !result) return scanFailure('execution_failed', platform)
    return { ok: true, value: result }
  } catch (cause) { return scanFailure(classify(cause), platform) }
}
