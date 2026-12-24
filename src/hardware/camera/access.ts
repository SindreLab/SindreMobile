import { CameraIssue, cameraFailure, cameraReason, readQR, type CameraApi, type ScanKind } from './scan.ts'
import type { Result } from '../../platform/capability.ts'
import type { MobileFile } from '../../storage/file/reference.ts'

export type CaptureKind = 'photo' | 'video' | 'gallery'
export type RecordVideoOptions = { /** 最长拍摄秒数，默认 10，跨端取 3–60。 */ maxSeconds?: number }
export type ContinuousScanOptions = { kind?: ScanKind; repeatDelayMs?: number; signal?: AbortSignal }
export type CameraDriver = {
  scanAlbum?: (kind: ScanKind) => Promise<{ result: string }>
  scanContinuous?: (
    onCode: (value: string) => void | Promise<void>,
    options: ContinuousScanOptions,
  ) => Promise<{ count: number }>
  scan?: (kind: ScanKind) => Promise<{ result: string }>
  select?: (kind: CaptureKind, maxSeconds: number) => Promise<MobileFile>
}

/** 仅向业务返回可传给 http.upload 的单个本地文件；不带 EXIF、相册标识或原生错误。 */
export function localFile(path: unknown, name: unknown, size: unknown): MobileFile {
  if (typeof path !== 'string' || !path.trim() || path.includes('\0'))
    throw new CameraIssue('execution_failed')
  if (
    size !== undefined &&
    size !== null &&
    (typeof size !== 'number' || !Number.isFinite(size) || size <= 0)
  )
    throw new CameraIssue('execution_failed')
  const safeName =
    ((typeof name === 'string' && name) || path).split(/[\\/]/).pop()?.split(/[?#]/)[0] || 'media'
  return { path, name: safeName, ...(typeof size === 'number' ? { size } : {}) }
}

/** 硬件和系统窗口独占；注入或导入不请求权限，两次点击不会打开两个系统选择器。 */
export function createCameraMedia(platform: string, get: () => CameraDriver | undefined) {
  let busy = false
  async function perform<T>(
    api: CameraApi,
    fn: (driver: CameraDriver) => Promise<Result<T>>,
  ): Promise<Result<T>> {
    if (busy) return cameraFailure(api, platform, 'unavailable')
    busy = true
    try {
      return await fn(get() ?? {})
    } catch (cause) {
      return cameraFailure(api, platform, cameraReason(cause))
    } finally {
      busy = false
    }
  }
  const scan = (kind: ScanKind) =>
    perform<string>(kind === 'qr' ? 'camera.scanQRCode' : 'camera.scanBarcode', (driver) =>
      readQR(platform, driver.scan ? () => driver.scan!(kind) : undefined, kind),
    )
  const pick = (api: CameraApi, kind: CaptureKind, maxSeconds = 10) =>
    perform<MobileFile>(api, async (driver) => {
      if (kind === 'video' && (!Number.isInteger(maxSeconds) || maxSeconds < 3 || maxSeconds > 60))
        return { ok: false, reason: 'execution_failed', message: 'maxSeconds 应为 3～60 的整数。' }
      if (!driver.select) return cameraFailure(api, platform, 'unsupported')
      return { ok: true, value: await driver.select(kind, maxSeconds) }
    })
  return {
    camera: {
      /** 点击时扫描二维码：await camera.scanQRCode()。 */
      scanQRCode: () => scan('qr'),
      /** 点击时扫描一维条码：await camera.scanBarcode()。 */
      scanBarcode: () => scan('barcode'),
      /** 手工选择一张图片本地识码；iOS 只支持 QR。 */
      scanAlbum: (kind: ScanKind = 'qr') =>
        perform<string>('camera.scanAlbum', async (driver) => {
          if (kind !== 'qr' && kind !== 'barcode')
            return cameraFailure('camera.scanAlbum', platform, 'execution_failed')
          if (!driver.scanAlbum) return cameraFailure('camera.scanAlbum', platform, 'unsupported')
          const { result } = await driver.scanAlbum(kind)
          return typeof result === 'string' && result.length
            ? { ok: true, value: result }
            : cameraFailure('camera.scanAlbum', platform, 'unavailable')
        }),
      /** 保持前台取景并逐条交给调用方；在扫描页点完成才返回计数。 */
      scanContinuous: (
        onCode: (value: string) => void | Promise<void>,
        options: ContinuousScanOptions = {},
      ) =>
        perform<{ count: number }>('camera.scanContinuous', async (driver) => {
          const kind = options.kind ?? 'qr',
            delay = options.repeatDelayMs ?? 1200
          if (
            typeof onCode !== 'function' ||
            (kind !== 'qr' && kind !== 'barcode') ||
            !Number.isInteger(delay) ||
            delay < 0 ||
            delay > 120_000
          )
            return cameraFailure('camera.scanContinuous', platform, 'execution_failed')
          if (options.signal?.aborted) return cameraFailure('camera.scanContinuous', platform, 'cancelled')
          if (!driver.scanContinuous) return cameraFailure('camera.scanContinuous', platform, 'unsupported')
          return {
            ok: true,
            value: await driver.scanContinuous(onCode, { ...options, kind, repeatDelayMs: delay }),
          }
        }),
      /** 使用系统相机拍摄单张照片，不从相册替代：await camera.takePhoto()。 */
      takePhoto: () => pick('camera.takePhoto', 'photo'),
      /** 使用系统相机录像：await camera.recordVideo({ maxSeconds: 15 })。 */
      recordVideo: (options: RecordVideoOptions = {}) =>
        pick('camera.recordVideo', 'video', options.maxSeconds),
    },
    image: {
      /** 通过系统选择器选一张图片，不遍历相册：await image.pick()。 */
      pick: () => pick('image.pick', 'gallery'),
    },
  }
}

// 可选 Expo 宿主只在挂载期间提供驱动。卸载旧宿主不影响新宿主。
const mounts = new Set<CameraDriver>()
export function currentNativeCamera() {
  return [...mounts].at(-1)
}
export function bindNativeCamera(driver: CameraDriver) {
  mounts.add(driver)
  return () => {
    mounts.delete(driver)
  }
}
