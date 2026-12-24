import { localFile, type CameraDriver, type ContinuousScanOptions } from './access.ts'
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
export type ScanFrame = { id: number; kind: ScanKind; continuous?: boolean }
type Codes = readonly { type: string; data: string }[]
type AlbumDecoder = (uri: string, kind: ScanKind) => Promise<Codes>
type Streaming = {
  onCode: (value: string) => void | Promise<void>
  delay: number
  signal?: AbortSignal
  abort?: () => void
  recent: Map<string, number>
  count: number
  pending: boolean
  finishing: boolean
}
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
    id = 0,
    authorizing = false
  let active:
    | {
        frame: ScanFrame
        resolve: (r: string) => void
        reject: (e: unknown) => void
        visible: boolean
        stream?: Streaming
      }
    | undefined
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
  function close(
    frame: ScanFrame | undefined,
    value?: string,
    cause: unknown = new CameraIssue('cancelled'),
  ) {
    if (!frame || !active || frame !== active.frame) return
    const request = active
    active = undefined
    if (alive && request.visible) show(null)
    request.stream?.signal?.removeEventListener('abort', request.stream.abort!)
    if (value !== undefined) request.resolve(value)
    else request.reject(cause)
  }
  function start(kind: ScanKind, stream?: Streaming) {
    if (active) throw new CameraIssue('unavailable')
    check()
    const frame: ScanFrame = { id: ++id, kind, ...(stream ? { continuous: true } : {}) }
    return new Promise<string>((resolve, reject) => {
      active = { frame, resolve, reject, visible: false, stream }
      if (stream?.signal) {
        stream.abort = () => close(frame)
        stream.signal.addEventListener('abort', stream.abort, { once: true })
        if (stream.signal.aborted) {
          close(frame)
          return
        }
      }
      authorize(() => active?.frame === frame)
        .then(() => {
          if (active?.frame !== frame) return
          active.visible = true
          show(frame)
        })
        .catch((e) => close(frame, undefined, e))
    })
  }
  const supports = (kind: ScanKind, type: string) =>
    kind === 'qr' ? type === 'qr' : linearCodes.some((v) => v === type)
  const driver: CameraDriver = {
    scan: async (kind) => ({ result: await start(kind) }),
    scanContinuous: async (onCode, options: ContinuousScanOptions) => ({
      count: Number(
        await start(options.kind ?? 'qr', {
          onCode,
          delay: options.repeatDelayMs ?? 1200,
          signal: options.signal,
          recent: new Map(),
          count: 0,
          pending: false,
          finishing: false,
        }),
      ),
    }),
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
    driver,
    decode(frame: ScanFrame, type: string, data: string) {
      if (typeof data !== 'string' || !data.length) return
      const run = active
      if (!run || run.frame !== frame || !run.visible || !foreground() || !supports(frame.kind, type)) return
      if (!run.stream) {
        close(frame, data)
        return
      }
      const stream = run.stream,
        now = Date.now(),
        previous = stream.recent.get(data)
      if (stream.pending || stream.finishing || (previous !== undefined && now - previous < stream.delay))
        return
      stream.recent.set(data, now)
      if (stream.recent.size > 256) stream.recent.delete(stream.recent.keys().next().value!)
      stream.pending = true
      stream.count++
      Promise.resolve()
        .then(() => {
          if (active !== run) throw new CameraIssue('cancelled')
          return stream.onCode(data)
        })
        .then(() => {
          if (active !== run) return
          stream.pending = false
          if (stream.finishing) close(frame, String(stream.count))
        })
        .catch((e) =>
          close(frame, undefined, e instanceof CameraIssue ? e : new CameraIssue('execution_failed')),
        )
    },
    finish(frame: ScanFrame) {
      if (active?.frame !== frame || !active.stream) return
      active.stream.finishing = true
      if (!active.stream.pending) close(frame, String(active.stream.count))
    },
    cancel(frame: ScanFrame) {
      close(frame)
    },
    failed(frame: ScanFrame) {
      close(frame, undefined, new CameraIssue('unavailable'))
    },
    visibility(state: string) {
      if (state === 'background' || (active?.visible && state !== 'active')) close(active?.frame)
    },
    dispose() {
      alive = false
      close(active?.frame)
    },
  }
}
