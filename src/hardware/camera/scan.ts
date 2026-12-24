import { capabilityFailure, type Reason, type Result } from '../../platform/capability.ts'

export type ScanKind = 'qr' | 'barcode'
export type CameraApi =
  | 'camera.scanQRCode'
  | 'camera.scanBarcode'
  | 'camera.scanAlbum'
  | 'camera.scanContinuous'
  | 'camera.takePhoto'
  | 'camera.recordVideo'
  | 'image.pick'

const scanHints: Record<Reason, string> = {
  unsupported: '此平台暂不支持扫码，可手动输入编号。',
  permission_denied: '未获得相机权限，可手动输入编号。',
  unavailable: '相机当前不可用，可手动输入编号。',
  execution_failed: '扫码未完成，可重试或手动输入。',
  cancelled: '已取消扫码。',
}
const pickHints: Record<Reason, string> = {
  unsupported: '当前平台未接入此种媒体选取方式。',
  permission_denied: '未获得当前操作所需权限。',
  unavailable: '设备或选择窗口当前不可用，请直接点击后再试。',
  execution_failed: '未能取得有效媒体文件。',
  cancelled: '已取消操作。',
}
export function cameraFailure<T>(api: CameraApi, platform: string, reason: Reason): Result<T> {
  return capabilityFailure<T>(
    api,
    platform,
    reason,
    (api.startsWith('camera.scan') ? scanHints : pickHints)[reason],
  )
}
export class CameraIssue extends Error {
  readonly reason: Reason
  constructor(reason: Reason) {
    super(reason)
    this.reason = reason
  }
}
/** 仅分类，不向日志或界面转发原生错误、文件名及扫码内容。 */
export function cameraReason(cause: unknown): Reason {
  if (cause instanceof CameraIssue) return cause.reason
  const e = cause && typeof cause === 'object' ? (cause as Record<string, unknown>) : {}
  const text = [e.name, e.code, e.errMsg, e.message].filter((x) => typeof x === 'string').join(' ')
  if (/cancel|abort/i.test(text)) return 'cancelled'
  if (/notallowed|securityerror|permission|auth.*(?:deny|denied|forbid)|user denied/i.test(text))
    return 'permission_denied'
  if (/not.?supported|unsupported|unavailable.?on.?this.?platform/i.test(text)) return 'unsupported'
  if (
    /no camera|no_camera|camera.*(?:busy|unavailable)|not.?found|no activity|missing.activity|not.?readable|unavailable/i.test(
      text,
    )
  )
    return 'unavailable'
  return 'execution_failed'
}
/** 调用方只得到文本，不自动打开链接、执行指令或记录内容。 */
export async function readQR(
  platform: string,
  run?: () => Promise<{ result: string }>,
  kind: ScanKind = 'qr',
): Promise<Result<string>> {
  const api = kind === 'qr' ? 'camera.scanQRCode' : 'camera.scanBarcode'
  if (!run) return cameraFailure(api, platform, 'unsupported')
  try {
    const { result } = await run()
    if (typeof result !== 'string' || !result.length) return cameraFailure(api, platform, 'execution_failed')
    return { ok: true, value: result }
  } catch (e) {
    return cameraFailure(api, platform, cameraReason(e))
  }
}
