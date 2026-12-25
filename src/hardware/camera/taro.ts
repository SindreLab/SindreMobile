import type Taro from '@tarojs/taro'
import type { MobileFile } from '../../storage/file/picker.ts'
import { chooseBrowserFile } from '../../storage/file/browser.ts'
import { createCameraMedia, localFile } from './access.ts'
import { CameraIssue } from './scan.ts'
import { currentWeChatScan } from './wechat-scan.ts'

type TaroCamera = Pick<typeof Taro,'canIUse'|'scanCode'|'chooseMedia'>
export function taroCamera(platform: string | undefined, api: TaroCamera) {
  if (platform === 'h5') return createCameraMedia('H5', () => ({
    async select(kind): Promise<MobileFile> {
      // HTML capture 只是建议，桌面可返回图库文件；不能据此报告「已拍摄」。
      if (kind !== 'gallery') throw new CameraIssue('unsupported')
      const selected = await chooseBrowserFile('image/*')
      if (!(selected.type ? /^image\//i.test(selected.type) : /\.(?:png|jpe?g|gif|webp|avif|heic|heif|bmp|tiff?)$/i.test(selected.name)) || !selected.size)
        throw new CameraIssue('execution_failed')
      return {name:selected.name, size:selected.size, blob:selected}
    },
  }))
  if (platform !== 'weapp') return createCameraMedia('UNKNOWN', () => undefined)
  return createCameraMedia('WEAPP', () => ({
    scanContinuous: currentWeChatScan(),
    async scan(kind) {
      if (!api.canIUse?.('scanCode') || typeof api.scanCode !== 'function') throw new CameraIssue('unsupported')
      return api.scanCode({ scanType:[kind === 'qr' ? 'qrCode' : 'barCode'] })
    },
    async select(kind, maxSeconds) {
      if (!api.canIUse?.('chooseMedia') || typeof api.chooseMedia !== 'function') throw new CameraIssue('unsupported')
      const media = kind === 'video' ? 'video' : 'image'
      const r = await api.chooseMedia({count:1, sourceType:[kind === 'gallery' ? 'album' : 'camera'],
        mediaType:[media], ...(kind === 'video' ? {maxDuration:maxSeconds} : {})})
      const file = r.tempFiles?.[0]
      const reported = file?.fileType || r.type
      if (!file || r.tempFiles.length !== 1 || (reported && reported !== media)) throw new CameraIssue('execution_failed')
      return localFile(file.tempFilePath, undefined, file.size)
    },
  }))
}
