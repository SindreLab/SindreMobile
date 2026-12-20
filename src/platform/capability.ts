/** 可选能力返回值。用户取消和权限拒绝分开，不把缺失能力包装成成功。 */
export type Reason = 'unsupported' | 'permission_denied' | 'unavailable' | 'execution_failed' | 'cancelled'
export type Result<T> = { ok: true; value: T } | { ok: false; reason: Reason; message: string }
const seen = new Set<string>()
/** 仅记录代码内定义的能力与平台类别，不写用户输入，也不记录原生错误原文。 */
export function capabilityFailure<T>(name: string, platform: string, reason: Reason, message: string): Result<T> {
  const key = [name, platform, reason].join(':')
  if (reason !== 'cancelled' && !seen.has(key)) {
    seen.add(key)
    console.warn('[SindreMobile]', key)
  }
  return { ok: false, reason, message }
}
