import { AppState, Platform, Linking } from '../../hardware/wireless/runtime.native.ts'
import { NativeIssue } from '../../platform/wechat.ts'
import { share } from '../actions/index.native.ts'
import { appsFor, unsupported, type AppsHost, type AppDriver } from './core.ts'
export type { AppsHost, AppCatalogue, AppTarget, Availability } from './core.ts'
let host: AppsHost = {}
export function setNativeAppsHost(v: AppsHost = {}) {
  host = { ...v }
  return { ok: true as const, value: undefined }
}
function driver(): AppDriver {
  const h = host,
    android = Platform.OS === 'android',
    native = h.platform
  const verify = (v: boolean) => {
    if (!v) throw new NativeIssue('unavailable', '系统没有可用的处理程序，或当前构建未开放该操作。')
  }
  return {
    platform: Platform.OS,
    active: () => AppState.currentState === 'active',
    share: share.text,
    version() {
      return {
        version: h.application?.nativeApplicationVersion ?? null,
        build: h.application?.nativeBuildVersion ?? null,
      }
    },
    async availability(t) {
      if (android && t.androidPackage && native?.appPresence) {
        const p = await native.appPresence(t.androidPackage)
        return p === 'visible' || p === 'not_installed' ? p : 'unknown'
      }
      if (!android && t.iosScheme) {
        try {
          return (await Linking.canOpenURL(t.iosScheme + '://')) ? 'visible' : 'unknown'
        } catch {
          return 'unknown'
        }
      }
      return 'unknown'
    },
    async open(t) {
      if (android && t.androidPackage && native?.launchApp) {
        verify(await native.launchApp(t.androidPackage))
        return
      }
      if (!android && t.iosScheme) {
        if (!(await Linking.canOpenURL(t.iosScheme + '://')))
          throw new NativeIssue('unavailable', '此应用不可见，或未声明可查询的 Scheme。')
        await Linking.openURL(t.iosScheme + '://')
        return
      }
      if (t.webURL) {
        await Linking.openURL(t.webURL)
        return
      }
      return unsupported()
    },
    async url(v) {
      await Linking.openURL(v)
    },
    async settings(t) {
      if (!t) {
        await Linking.openSettings()
        return
      }
      if (!android || !t.androidPackage || !native?.appSettings) return unsupported()
      verify(await native.appSettings(t.androidPackage))
    },
    async install(v) {
      if (!android || !native?.installWithUI) return unsupported()
      verify(await native.installWithUI(v))
    },
    async uninstall(t) {
      if (!android || !t.androidPackage || !native?.uninstallWithUI) return unsupported()
      verify(await native.uninstallWithUI(t.androidPackage))
    },
    async update() {
      if (!h.updates?.isEnabled || !h.updates.checkForUpdateAsync)
        return unsupported('当前宿主未开启 Expo Updates。')
      return (await h.updates.checkForUpdateAsync()).isAvailable === true
    },
  }
}
export const apps = appsFor(driver)
