import Taro from '@tarojs/taro'
import { readQR, scanFailure } from './scan'

/** 例：const result = await camera.scanQRCode()。仅微信扫码适配已接入，真机仍须验收。 */
export const camera = {
  async scanQRCode() {
    if (process.env.TARO_ENV === 'h5') return readQR('H5')
    const env = process.env.TARO_ENV === 'weapp' ? 'WEAPP' : 'UNKNOWN'
    try {
      const available = env === 'WEAPP' && typeof Taro.canIUse === 'function' && Taro.canIUse('scanCode')
      return await readQR(env, available ? () => Taro.scanCode({ scanType: ['qrCode'] }) : undefined)
    } catch {
      return scanFailure('unavailable', env)
    }
  },
}
