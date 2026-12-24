import { wechat, native } from '../../platform/wechat.ts'
import { share } from '../actions/index.ts'
import { appsFor, unsupported, type AppDriver } from './core.ts'
export type { AppsHost, AppCatalogue, AppTarget, Availability } from './core.ts'
export function setNativeAppsHost(_host?: import('./core.ts').AppsHost) {
  return { ok: false as const, reason: 'unsupported' as const, message: '非原生端无需该绑定。' }
}
function driver(): AppDriver {
  const h = wechat()
  if (h.platform === 'WEAPP')
    return {
      platform: h.platform,
      active: () => true,
      version() {
        const sys = h.runtime?.getAccountInfoSync
        if (typeof sys !== 'function') return { version: null, build: null }
        const i = sys.call(h.runtime) as { miniProgram?: { version?: string } }
        return { version: i?.miniProgram?.version || null, build: null }
      },
      async open(t) {
        if (!t.miniProgram) return unsupported('微信仅可跳转已配置的目标小程序。')
        await native(h, 'navigateToMiniProgram', { appId: t.miniProgram }, { timeoutMs: 120000 })
      },
      async settings(t) {
        if (t) return unsupported()
        await native(h, 'openSetting', {}, { timeoutMs: 120000 })
      },
      share: share.text,
    }
  if (h.platform === 'H5') {
    const link = async (url: string) => {
      if (typeof window === 'undefined') return unsupported()
      // 同页导航不需要弹窗，也不会读取目标页面；成功表示交给浏览器，不等于安装或打开了客户端。
      window.location.assign(url)
    }
    return {
      platform: h.platform,
      active: () =>
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        navigator.userActivation?.isActive !== false,
      async open(t) {
        if (!t.webURL) return unsupported('没有配置该目标的 HTTPS 入口。')
        await link(t.webURL)
      },
      url: link,
      share: share.text,
    }
  }
  return { platform: h.platform, active: () => false }
}
export const apps = appsFor(driver)
