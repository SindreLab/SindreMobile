import { Platform } from '../../hardware/wireless/runtime.native.ts'
import { capabilityFailure, type Result } from '../../platform/capability.ts'
import { setExpoNotificationHost } from '../notification/index.ts'
import { setExpoPersonalHost } from '../personal/index.native.ts'
import { setExpoBackgroundHost } from '../background/index.ts'
import { setNativeAppsHost } from '../apps/index.native.ts'
import type { NativeSystemServices } from './types.ts'
export type { NativeSystemServices, SystemDevice } from './types.ts'

/** 在原生 App 入口绑定需要的官方 Expo 模块，例如 setNativeSystemHosts({contacts,notifications})。不在初始化时请求权限或发起任何系统动作。 */
export function setNativeSystemHosts<F extends string = string>(
  options: NativeSystemServices<F> = {},
): Result<void> {
  const platform = Platform.OS,
    d = options.device
  if (platform !== 'ios' && platform !== 'android')
    return capabilityFailure(
      'system.setup',
      platform,
      'unsupported',
      '仅 Android 与 iOS 需要原生系统宿主。',
    )
  if (Boolean(options.taskManager) !== Boolean(options.backgroundTask))
    return capabilityFailure(
      'system.setup',
      platform,
      'execution_failed',
      '后台任务请同时传 taskManager 和 backgroundTask。',
    )
  const alarmKit =
    platform === 'ios' && d?.scheduleAlarm && d.listAlarms && d.cancelAlarm
      ? {
          scheduleAlarm: (v: Parameters<NonNullable<typeof d.scheduleAlarm>>[0]) => d.scheduleAlarm!(v),
          listAlarms: () => d.listAlarms!(),
          cancelAlarm: (id: string) => d.cancelAlarm!(id),
        }
      : undefined
  setExpoNotificationHost(options.notifications, { platform, channelId: options.channelId, alarmKit })
  setExpoPersonalHost({
    contacts: options.contacts,
    calendar: options.calendar,
    platform:
      platform === 'android' && d?.presentCalendar
        ? { presentCalendar: (e) => d.presentCalendar!(e) }
        : undefined,
  })
  setExpoBackgroundHost(
    options.backgroundTask && options.taskManager
      ? { platform, backgroundTask: options.backgroundTask, taskManager: options.taskManager }
      : undefined,
  )
  const android =
    platform === 'android' &&
    d?.appPresence &&
    d.launchApp &&
    d.appSettings &&
    d.installWithUI &&
    d.uninstallWithUI
      ? {
          appPresence: (p: string) => d.appPresence!(p),
          launchApp: (p: string) => d.launchApp!(p),
          appSettings: (p: string) => d.appSettings!(p),
          installWithUI: (s: string) => d.installWithUI!(s),
          uninstallWithUI: (p: string) => d.uninstallWithUI!(p),
        }
      : undefined
  setNativeAppsHost({ application: options.application, updates: options.updates, platform: android })
  return { ok: true, value: undefined }
}
