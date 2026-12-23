import { native, NativeIssue, wechat } from '../../platform/wechat.ts'
import { createLocation, withDeadline, type Coordinates, type ExpoLocationHost } from './fix.ts'
import { capabilityFailure } from '../../platform/capability.ts'
export type { LocationFix, ExpoLocationHost } from './fix.ts'

export const location = createLocation(() => {
  const host = wechat()
  if (host.platform === 'WEAPP') return {
    platform: 'WEAPP',
    read: (timeoutMs: number) => native<Coordinates>(host, 'getLocation', { type: 'wgs84' }, { timeoutMs }),
  }
  if (typeof window === 'undefined' || typeof document === 'undefined') return { platform: 'UNKNOWN' }
  return { platform: 'H5', async read(timeoutMs: number) {
    if (!window.isSecureContext || !navigator.geolocation) throw new NativeIssue('unsupported')
    if (document.visibilityState === 'hidden' || navigator.userActivation?.isActive === false)
      throw new NativeIssue('unavailable', '请回到页面并点击定位。')
    return withDeadline(new Promise<Coordinates>((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(p => resolve(p.coords), error => reject(
        new NativeIssue(error.code === 1 ? 'permission_denied' : 'unavailable')),
      { enableHighAccuracy: false, maximumAge: 0, timeout: timeoutMs })), timeoutMs)
  } }
})

/** 微信和浏览器直接用系统接口，不接受原生模块替代。 */
export function setExpoLocationHost(_host?: ExpoLocationHost) {
  return capabilityFailure<void>('location.bind', wechat().platform, 'unsupported', '只有原生宿主需要绑定 expo-location。')
}
