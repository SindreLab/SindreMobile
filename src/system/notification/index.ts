import { schedules, type AlarmKitHost, type ReminderTime, type ScheduleHost } from './schedule.ts'
export type { ReminderTime,ReminderRequest,AlarmKitHost,AlarmRecord,ScheduleHost } from './schedule.ts'
import { capabilityFailure, type Reason, type Result } from '../../platform/capability.ts'

/** 仅使用 Expo 本地通知的两项公开方法；其他端无需安装该可选原生模块。 */
export interface ExpoNotificationHost {
  getPermissionsAsync(): Promise<{ granted: boolean; status: string; ios?: { status: number } }>
  scheduleNotificationAsync(request: {
    content: { title: string; body?: string }
    trigger: null | { channelId: string }
  }): Promise<string>
}

let nativeHost: { api: ExpoNotificationHost; channelId?: string; platform?:'android'|'ios'; alarmKit?:AlarmKitHost } | undefined
let alarmOnly: {platform:'ios';alarmKit:AlarmKitHost} | undefined
/** 原生宿主可在启动时绑定一次。应用负责授予通知权限、注册 Android 渠道及配置前台展示。 */
export function setExpoNotificationHost(api: ExpoNotificationHost | undefined, options: { channelId?: string; platform?:'android'|'ios'; alarmKit?:AlarmKitHost } = {}): void {
  nativeHost = api ? { api, ...options } : undefined
  alarmOnly = options.platform==='ios'&&options.alarmKit ? {platform:'ios',alarmKit:options.alarmKit}:undefined
}

function fail(platform: string, reason: Reason, message: string): Result<void> {
  return capabilityFailure('system.notification', platform, reason, message)
}
const notGranted = (platform: string, denied: boolean) => denied
  ? fail(platform, 'permission_denied', '系统通知权限已被拒绝。可使用应用内提示。')
  : fail(platform, 'unavailable', '尚未取得通知权限。请在用户选择开启通知时请求授权。')

declare const wx: { onAppShow?: unknown } | undefined

function context(){
  const bound=nativeHost
  return {platform:bound?.platform??alarmOnly?.platform??(bound?'RN':'unknown'),channelId:bound?.channelId,
    // Expo SDK 58 的完整 Notifications 还含查询和取消入口；旧版即时通知宿主继续独立工作。
    api:bound?.api as (ScheduleHost&ExpoNotificationHost)|undefined,alarmKit:bound?.alarmKit??alarmOnly?.alarmKit}
}
const notices=schedules(context,false), alarms=schedules(context,true)
export const alarm = {
  /** 例如 alarm.set(Date.now()+3600000,{title:'准备出发'})；普通通知不冒充闹钟。 */
  set(at:ReminderTime,options:{title:string;body?:string}){return alarms.schedule({...options,at})},
  getAll:alarms.getAll,cancel:alarms.cancel,
}
export const notification = {
  schedule:notices.schedule,getAll:notices.getAll,cancel:notices.cancel,
  /** 例：await notification.show('导出完成')。成功仅表示系统 API 已接收，不保证弹出或送达。 */
  async show(title: string, options: { body?: string } = {}): Promise<Result<void>> {
    let platform = 'UNKNOWN'
    if (!options || typeof options !== 'object')
      return fail(platform, 'execution_failed', '通知选项须为对象。')
    const content = options.body === undefined ? { title } : { title, body: options.body }
    if (typeof title !== 'string' || !title.trim() ||
        (content.body !== undefined && typeof content.body !== 'string'))
      return fail(platform, 'execution_failed', '通知标题不能为空，正文须为文本。')
    try {
      const native = nativeHost
      if (native) {
        platform = 'RN'
        const permission = await native.api.getPermissionsAsync()
        // Expo IosAuthorizationStatus: DENIED=1，PROVISIONAL=3，EPHEMERAL=4。
        // 有限授权允许系统安静/临时呈现；绝不把明确的拒绝当作授权。
        const ios = permission.ios?.status
        if (permission.status === 'denied' || ios === 1) return notGranted(platform, true)
        if (!permission.granted && ios !== 3 && ios !== 4) return notGranted(platform, false)
        const id = await native.api.scheduleNotificationAsync({
          content, trigger: native.channelId ? { channelId: native.channelId } : null,
        })
        return typeof id === 'string' && id.length > 0 ? { ok: true, value: undefined }
          : fail(platform, 'execution_failed', '系统未返回本地通知标识。')
      }
      if (typeof wx !== 'undefined' && typeof wx.onAppShow === 'function')
        return fail('WEAPP', 'unsupported', '微信小程序不提供此本地系统通知；可使用应用内提示。')
      if (typeof window === 'undefined' || typeof document === 'undefined')
        return fail(platform, 'unsupported', '未接入本地系统通知宿主；可使用应用内提示。')
      platform = 'H5'
      if (!window.isSecureContext || typeof Notification === 'undefined')
        return fail(platform, 'unsupported', '此浏览器环境不支持安全的本地通知；可使用应用内提示。')
      if (Notification.permission !== 'granted') return notGranted(platform, Notification.permission === 'denied')

      // 不注册 Service Worker，也不等待 .ready（应用没有注册时会一直挂起）。
      const registration = await navigator.serviceWorker?.getRegistration?.()
      if (registration?.active && typeof registration.showNotification === 'function')
        await registration.showNotification(title, { body: content.body })
      else {
        // 移动浏览器可能只允许已有 Service Worker 发送，不把该异常当作成功。
        try { new Notification(title, { body: content.body }) } catch (error) {
          if (error instanceof TypeError && Notification.permission === 'granted')
            return fail(platform, 'unavailable', '此浏览器需要活动的 Service Worker 才能发送本地通知。')
          throw error
        }
      }
      return { ok: true, value: undefined }
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'NotAllowedError' ||
          (platform === 'H5' && typeof Notification !== 'undefined' && Notification.permission === 'denied'))
        return notGranted(platform, true)
      return fail(platform, 'execution_failed', '本地通知提交失败，可使用应用内提示。')
    }
  },
}
