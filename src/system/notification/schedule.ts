import { NativeIssue, optional } from '../../platform/wechat.ts'

export type ReminderTime =
  number | Date | { hour: number; minute: number; weekdays?: readonly number[]; timeZone?: string }
export type ReminderRequest = { title: string; body?: string; at: ReminderTime }
type Grant = { granted?: boolean; status?: string; canAskAgain?: boolean; ios?: { status?: number } }
type NativeRequest = {
  identifier: string
  content: { title?: string | null; data?: Record<string, unknown> | null }
  trigger: unknown
}
export interface ScheduleHost {
  getPermissionsAsync(): Promise<Grant>
  requestPermissionsAsync?(): Promise<Grant>
  getExactAlarmPermissionsAsync?(): Promise<Grant>
  requestExactAlarmPermissionsAsync?(): Promise<Grant>
  scheduleNotificationAsync(options: {
    identifier: string
    content: { title: string; body?: string; data: Record<string, unknown> }
    trigger: Record<string, unknown>
  }): Promise<string>
  getAllScheduledNotificationsAsync(): Promise<NativeRequest[]>
  cancelScheduledNotificationAsync(id: string): Promise<void>
}
export type AlarmRecord = {
  id: string
  title: string
  mode: 'android-alarm-clock' | 'ios-alarmkit' | 'local-notification'
}
const scope = 'sindremobile/reminder/v1'
const nope = (message = '此平台不能安排可靠的后台提醒。'): never => {
  throw new NativeIssue('unsupported', message)
}
const invalid = (message: string): never => {
  throw new NativeIssue('execution_failed', message)
}
let seq = 0
function key() {
  seq = (seq + 1) % 1000000
  return (
    'sm-' +
    Date.now().toString(36) +
    '-' +
    seq.toString(36) +
    '-' +
    Math.random().toString(36).slice(2, 11)
  )
}
export function remindersAt(
  value: ReminderTime,
  os: string,
  exact: boolean,
): Record<string, unknown>[] {
  if (typeof value === 'number' || value instanceof Date) {
    const time = value instanceof Date ? value.getTime() : value
    if (!Number.isSafeInteger(time) || !Number.isFinite(new Date(time).getTime()) || time <= Date.now())
      return invalid('提醒时间必须是将来的有效毫秒时间戳。')
    return [{ type: 'date', date: time }]
  }
  if (
    !value ||
    typeof value !== 'object' ||
    !Number.isInteger(value.hour) ||
    value.hour < 0 ||
    value.hour > 23 ||
    !Number.isInteger(value.minute) ||
    value.minute < 0 ||
    value.minute > 59
  )
    return invalid('时分应在 00:00 至 23:59 之间。')
  const { hour, minute, timeZone } = value
  const days = value.weekdays === undefined ? [] : value.weekdays
  if (
    !Array.isArray(days) ||
    days.length > 7 ||
    days.some((d) => !Number.isInteger(d) || d < 1 || d > 7) ||
    new Set(days).size !== days.length ||
    (value.weekdays !== undefined && !days.length)
  )
    return invalid('星期使用 1=周日 到 7=周六，不得重复。')
  if (timeZone !== undefined) {
    try {
      new Intl.DateTimeFormat('en', { timeZone }).format(0)
    } catch {
      return invalid('时区名称无效。')
    }
    if (timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone) {
      if (os !== 'ios' || exact)
        return nope('这个平台的重复闹钟只能使用设备本地时区；单次提醒可传确切时间。')
      return (days.length ? days : [undefined]).map((weekday) => ({
        type: 'calendar',
        hour,
        minute,
        timezone: timeZone,
        repeats: true,
        ...(weekday === undefined ? {} : { weekday }),
      }))
    }
  }
  return days.length
    ? days.map((weekday) => ({ type: 'weekly', weekday, hour, minute }))
    : [{ type: 'daily', hour, minute }]
}
export function validateMessage(v: { title: string; body?: string }) {
  if (
    !v ||
    typeof v.title !== 'string' ||
    !v.title.trim() ||
    v.title.length > 180 ||
    (v.body !== undefined && (typeof v.body !== 'string' || v.body.length > 3000))
  )
    invalid('请提供简短标题，正文须为文本。')
}
export type AlarmKitHost = {
  listAlarms(): Promise<{ id: string; title?: string }[]>
  scheduleAlarm(at: {
    title: string
    timeMs?: number
    hour?: number
    minute?: number
    weekdays?: number[]
  }): Promise<string | null>
  cancelAlarm(id: string): Promise<boolean>
}
async function alarmKitCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    const code = e && typeof e === 'object' && 'code' in e ? e.code : undefined
    if (code === 'ERR_SINDRE_UNSUPPORTED') return nope('此系统不支持 AlarmKit 或宿主未配置使用说明。')
    if (code === 'ERR_SINDRE_PERMISSION') throw new NativeIssue('permission_denied')
    if (code === 'ERR_SINDRE_UNAVAILABLE') throw new NativeIssue('unavailable')
    throw e
  }
}
type Context = { platform: string; api?: ScheduleHost; channelId?: string; alarmKit?: AlarmKitHost }
export function schedules(get: () => Context, exact: boolean) {
  const kind = exact ? 'alarm' : 'notification',
    wanted = (r: NativeRequest) =>
      r.content?.data?.sindreScope === scope && r.content.data.kind === kind
  const need = (c: Context) =>
    typeof c.api?.getAllScheduledNotificationsAsync === 'function' &&
    typeof c.api?.cancelScheduledNotificationAsync === 'function'
      ? c.api
      : nope()
  const mode = (c: Context): AlarmRecord['mode'] =>
    !exact ? 'local-notification' : c.platform === 'ios' ? 'ios-alarmkit' : 'android-alarm-clock'
  return {
    /** 例如 notification.schedule({title:'开始检查',at:Date.now()+60000})。 */
    schedule(v: ReminderRequest) {
      const c = get()
      return optional(kind + '.schedule', c, async () => {
        validateMessage(v)
        const triggers = remindersAt(v.at, c.platform, exact)
        if (exact && c.platform === 'ios') {
          const a = c.alarmKit ?? nope('此 iOS 版本或构建没有 AlarmKit，不会将普通通知冒充闹钟。')
          const vtime = v.at,
            native =
              typeof vtime === 'number' || vtime instanceof Date
                ? { timeMs: Number(vtime) }
                : {
                    hour: vtime.hour,
                    minute: vtime.minute,
                    weekdays: vtime.weekdays ? [...vtime.weekdays] : [1, 2, 3, 4, 5, 6, 7],
                  }
          const publicId = await alarmKitCall(() => a.scheduleAlarm({ title: v.title, ...native }))
          if (!publicId) return nope('当前设备不支持 AlarmKit。')
          return { id: publicId, title: v.title, mode: mode(c) }
        }
        if (exact && c.platform !== 'android') return nope('不支持系统闹钟；可明确选择通知或前台计时。')
        const api = need(c)
        let grant = await api.getPermissionsAsync()
        if (grant.status === 'undetermined' && api.requestPermissionsAsync)
          grant = await api.requestPermissionsAsync()
        if (
          grant.status === 'denied' ||
          grant.ios?.status === 1 ||
          (!grant.granted && grant.ios?.status !== 3 && grant.ios?.status !== 4)
        )
          throw new NativeIssue('permission_denied')
        if (exact) {
          if (!api.getExactAlarmPermissionsAsync) return nope('此驱动不支持 Android 准确闹钟。')
          let permission = await api.getExactAlarmPermissionsAsync()
          if (
            !permission.granted &&
            permission.canAskAgain !== false &&
            api.requestExactAlarmPermissionsAsync
          )
            permission = await api.requestExactAlarmPermissionsAsync()
          if (!permission.granted)
            throw new NativeIssue('permission_denied', '准确闹钟权限未获准，没有降级为普通通知。')
        }
        const id = key(),
          children: string[] = [],
          data = { sindreScope: scope, kind, group: id }
        try {
          for (const [i, trigger] of triggers.entries()) {
            const identifier = id + ':' + i
            const child = await api.scheduleNotificationAsync({
              identifier,
              content: { title: v.title, ...(v.body === undefined ? {} : { body: v.body }), data },
              trigger: {
                ...trigger,
                ...(c.channelId ? { channelId: c.channelId } : {}),
                ...(exact ? { delivery: 'alarmClock' } : {}),
              },
            })
            if (typeof child !== 'string' || !child.length)
              throw new NativeIssue('execution_failed', '系统未返回提醒标识。')
            children.push(child)
          }
        } catch (e) {
          const undone = await Promise.allSettled(
            children.map((child) => api.cancelScheduledNotificationAsync(child)),
          )
          if (undone.some((r) => r.status === 'rejected'))
            throw new NativeIssue(
              'execution_failed',
              '部分提醒未能撤销，请在 getAll() 的列表中找到本组后取消。',
            )
          throw e
        }
        return { id, title: v.title, mode: mode(c) }
      })
    },
    /** 冷启动后重新查询系统；只列出由本 SDK 建立且尚未触发或取消的记录。 */
    getAll() {
      const c = get()
      return optional(kind + '.list', c, async () => {
        if (exact && c.platform === 'ios') {
          const a = c.alarmKit ?? nope()
          return (await alarmKitCall(() => a.listAlarms())).map((x) => ({
            id: x.id,
            title: x.title ?? '',
            mode: mode(c),
          }))
        }
        if (exact && c.platform !== 'android') return nope()
        const records = await need(c).getAllScheduledNotificationsAsync()
        const groups = new Map<string, AlarmRecord>()
        for (const r of records) {
          const group = r.content?.data?.group
          if (wanted(r) && typeof group === 'string' && group.startsWith('sm-'))
            groups.set(group, { id: group, title: r.content.title ?? '', mode: mode(c) })
        }
        return [...groups.values()]
      })
    },
    /** 按返回的 id 取消，只取消属于本类的提醒，不触碰宿主其它通知。 */
    cancel(id: string) {
      const c = get()
      return optional(kind + '.cancel', c, async () => {
        if (typeof id !== 'string' || !id.trim() || id.length > 128) invalid('请传入已返回的提醒 ID。')
        if (exact && c.platform === 'ios')
          return alarmKitCall(() => (c.alarmKit ?? nope()).cancelAlarm(id))
        if (exact && c.platform !== 'android') return nope()
        const api = need(c),
          rows = (await api.getAllScheduledNotificationsAsync()).filter(
            (r) => wanted(r) && r.content.data?.group === id,
          )
        for (const r of rows) await api.cancelScheduledNotificationAsync(r.identifier)
        return rows.length > 0
      })
    },
  }
}
