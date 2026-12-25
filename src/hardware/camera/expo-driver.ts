import { localFile, type CameraDriver } from './access.ts'
import { createScanView, type ScanFrame } from './scan-view.ts'
export type { ScanFrame } from './scan-view.ts'
import { CameraIssue, type ScanKind } from './scan.ts'

type Permission = { granted: boolean; canAskAgain: boolean }
type Options = {
  mediaTypes: ('images' | 'videos')[]
  allowsEditing: false
  base64: false
  exif: false
  videoMaxDuration?: number
}
type Asset = {
  uri: string
  type?: string | null
  mimeType?: string | null
  fileName?: string | null
  fileSize?: number | null
}
type Selection = { canceled: boolean; assets: Asset[] | null }
export interface ExpoPicker {
  getCameraPermissionsAsync(): Promise<Permission>
  requestCameraPermissionsAsync(): Promise<Permission>
  launchCameraAsync(options: Options): Promise<Selection>
  launchImageLibraryAsync(options: Options): Promise<Selection>
}
type Codes = readonly { type: string; data: string }[]
type AlbumDecoder = (uri: string, kind: ScanKind) => Promise<Codes>
export const linearCodes = [
  'ean13',
  'ean8',
  'upc_e',
  'upc_a',
  'code39',
  'code93',
  'code128',
  'itf14',
  'codabar',
] as const

/** 权限、结果及挂载按请求隔离。选择相册不申请整库读取权限，不索取 Base64 或 EXIF 字段。 */
export function createExpoCameraDriver(
  picker: ExpoPicker,
  show: (frame: ScanFrame | null) => void,
  foreground: () => boolean,
  decodeAlbum?: AlbumDecoder,
  albumBarcode = true,
) {
  let alive = true,
    authorizing = false
  function check() {
    if (!alive) throw new CameraIssue('cancelled')
    if (!foreground()) throw new CameraIssue('unavailable')
  }
  async function authorize(current = () => alive) {
    check()
    if (authorizing) throw new CameraIssue('unavailable')
    authorizing = true
    try {
      let permission = await picker.getCameraPermissionsAsync()
      if (!current() || !alive) throw new CameraIssue('cancelled')
      if (!foreground()) throw new CameraIssue('unavailable')
      if (!permission.granted && permission.canAskAgain)
        permission = await picker.requestCameraPermissionsAsync()
      if (!permission.granted) throw new CameraIssue('permission_denied')
      check()
    } finally {
      authorizing = false
    }
  }
  const supports = (kind: ScanKind, type: string) =>
    kind === 'qr' ? type === 'qr' : linearCodes.some((v) => v === type)
  const view = createScanView(show, foreground, authorize, supports)
  const driver: CameraDriver = {
    scan: view.scan,
    scanContinuous: view.scanContinuous,
    scanAlbum: decodeAlbum
      ? async (kind) => {
          if (kind === 'barcode' && !albumBarcode) throw new CameraIssue('unsupported')
          check()
          const file = await driver.select!('gallery', 10)
          check()
          if (!file.path) throw new CameraIssue('execution_failed')
          const found = await decodeAlbum(file.path, kind)
          check()
          const texts = [
            ...new Set(
              found
                .filter((v) => supports(kind, v.type) && typeof v.data === 'string' && v.data.length)
                .map((v) => v.data),
            ),
          ]
          if (texts.length !== 1) throw new CameraIssue('unavailable')
          return { result: texts[0]! }
        }
      : undefined,
    async select(kind, maxSeconds) {
      check()
      if (kind !== 'gallery') await authorize()
      const media = kind === 'video' ? 'video' : 'image'
      const options: Options = {
        mediaTypes: [media === 'video' ? 'videos' : 'images'],
        allowsEditing: false,
        base64: false,
        exif: false,
        ...(media === 'video' ? { videoMaxDuration: maxSeconds } : {}),
      }
      const result = await (kind === 'gallery'
        ? picker.launchImageLibraryAsync(options)
        : picker.launchCameraAsync(options))
      if (!alive || result.canceled) throw new CameraIssue('cancelled')
      const asset = result.assets?.[0]
      if (
        !asset ||
        result.assets?.length !== 1 ||
        (asset.type ?? asset.mimeType?.split('/')[0]) !== media ||
        !/^(?:file:\/\/|content:\/\/|\/)/i.test(asset.uri)
      )
        throw new CameraIssue('execution_failed')
      return localFile(asset.uri, asset.fileName, asset.fileSize)
    },
  }
  return {
    ...view, driver,
    dispose() { alive = false; view.dispose() },
  }
}
