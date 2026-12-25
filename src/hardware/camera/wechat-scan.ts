import type { CameraDriver } from './access.ts'
import { CameraIssue, type ScanKind } from './scan.ts'
import { createScanView, type ScanFrame } from './scan-view.ts'

type ActiveScan = NonNullable<CameraDriver['scanContinuous']>
const pages = new Set<ActiveScan>()
export const currentWeChatScan = () => [...pages].at(-1)
// 微信组件回调的码制名称与 Expo 不同；未知码制、PDF417 和小程序码不当成一维码或 QR。
const linear = new Set(['BARCODE','EAN8','EAN13','UPCA','UPCE','CODE128','CODE39','CODE93','ITF','ITF14','CODABAR','CODE25','RSS14','RSSEXPANDED'])
function matches(kind: ScanKind, raw: string) {
  if (typeof raw !== 'string') return false
  const type = raw.toUpperCase().replace(/[_ -]/g, '')
  return kind === 'qr' ? type === 'QRCODE' || type === 'QR' : linear.has(type)
}

/** 需挂在真正的微信页面；注册/显示页面时不访问相机，只有明确发起扫描才展示 camera 组件。 */
export function createWeChatScanPage(show: (frame: ScanFrame | null) => void, available: () => boolean) {
  let visible = false, disposed = false
  const controller = createScanView(show, () => visible, async () => {
    if (!available()) throw new CameraIssue('unsupported')
    // 微信会在首次挂载可见 camera 时自行申请权限，而非重复调用 authorize 或假装已授权。
  }, matches)
  return {
    controller,
    activate() { if (!disposed && !visible) { visible = true; pages.add(controller.scanContinuous) } },
    hide() { visible = false; pages.delete(controller.scanContinuous); controller.visibility('background') },
    dispose() {
      disposed = true; visible = false; pages.delete(controller.scanContinuous); controller.dispose()
    },
  }
}
