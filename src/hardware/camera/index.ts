import Taro from '@tarojs/taro'
import { readQR, scanFailure } from './scan'

/** 例：const result = await camera.scanQRCode()。仅微信扫码适配已接入，真机仍须验收。 */
export const camera = {
  async scanQRCode() {
    const env = Taro.getEnv()
    try {
      const available = env === Taro.ENV_TYPE.WEAPP && typeof Taro.canIUse === 'function' && Taro.canIUse('scanCode')
      return await readQR(env, available ? () => Taro.scanCode({ scanType: ['qrCode'] }) : undefined)
    } catch {
      return scanFailure('unavailable', env)
    }
  },
}
