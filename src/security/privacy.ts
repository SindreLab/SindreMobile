import type { Result } from '../platform/capability.ts'

type Release = () => Promise<Result<true>>
type Platform = 'android' | 'ios' | 'web' | 'weapp' | 'unknown'
export interface ScreenPrivacyHost {
  isAvailableAsync(): Promise<boolean>
  preventScreenCaptureAsync(key: string): Promise<void>
  allowScreenCaptureAsync(key: string): Promise<void>
  enableAppSwitcherProtectionAsync?(intensity?: number): Promise<void>
  disableAppSwitcherProtectionAsync?(): Promise<void>
}
type Lease = Readonly<{ kind: 'android-secure-window' | 'ios-app-switcher'; release: Release }>
function no<T>(reason: 'unsupported' | 'execution_failed', message: string): Result<T> {
  return { ok: false, reason, message }
}
/** 显式启用/释放当前应用的展示保护；不监听、不记录用户截图。多个调用者共享同一宿主/实例。 */
export function createScreenPrivacy(platform: Platform, host?: ScreenPrivacyHost) {
  let users = 0
  let turn: Promise<unknown> = Promise.resolve()
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const result = turn.then(work, work)
    turn = result.catch(() => {})
    return result
  }
  async function acquire(mode: 'capture' | 'preview'): Promise<Result<Lease>> {
    if (!host || !['ios', 'android'].includes(platform))
      return no('unsupported', '当前宿主不支持保护系统截图或最近任务快照。')
    if (platform === 'ios' && mode === 'capture')
      return no('unsupported', '此入口不能保证 iOS 系统截图被禁止；可单独保护任务预览。')
    if (
      platform === 'ios' &&
      (!host.enableAppSwitcherProtectionAsync || !host.disableAppSwitcherProtectionAsync)
    )
      return no('unsupported', '宿主缺少任务切换预览保护。')
    return exclusive(async () => {
      const key = 'sindremobile.application.privacy'
      try {
        if (!users) {
          if (!(await host.isAvailableAsync())) return no('unsupported', '设备未提供相应窗口保护。')
          if (platform === 'android') await host.preventScreenCaptureAsync(key)
          else await host.enableAppSwitcherProtectionAsync!(1)
        }
        users++
      } catch {
        return no('execution_failed', '系统没有确认已启用窗口保护。')
      }
      let released = false
      const release: Release = () =>
        exclusive(async () => {
          if (released) return { ok: true, value: true }
          try {
            if (users === 1) {
              if (platform === 'android') await host.allowScreenCaptureAsync(key)
              else await host.disableAppSwitcherProtectionAsync!()
            }
            users--
            released = true
            return { ok: true, value: true }
          } catch {
            return no('execution_failed', '系统未确认已解除保护，可重试释放。')
          }
        })
      return {
        ok: true,
        value: { kind: platform === 'android' ? 'android-secure-window' : 'ios-app-switcher', release },
      }
    })
  }
  return { preventScreenshot: () => acquire('capture'), hidePreview: () => acquire('preview') }
}
