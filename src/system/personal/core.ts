import { NativeIssue, optional } from '../../platform/wechat.ts'

export type EventDraft = {
  title: string
  start: number | Date
  end: number | Date
  location?: string
  notes?: string
}
export type ContactDraft = { name: string; familyName?: string; phone?: string }
export type ContactRow = { id?: string; name: string; phones?: string[] }
export type ContactList = { contacts: ContactRow[]; access: 'all' | 'limited' | 'unknown' }
type EventForm = { title: string; start: number; end: number; location?: string; notes?: string }
type Outcome = 'saved' | 'presented'
export type ContactQuery = { limit?: number; offset?: number; includePhones?: boolean }
export type PersonalHost = {
  platform: string
  active?(): boolean
  event?(e: EventForm): Promise<Outcome>
  add?(c: ContactDraft): Promise<Outcome>
  pick?(): Promise<ContactRow | null>
  list?(q: ContactQuery): Promise<ContactList>
}
export type Grant = {
  status?: string
  granted?: boolean
  canAskAgain?: boolean
  accessPrivileges?: 'all' | 'limited' | 'none'
}
export interface ExpoPersonalHost<F extends string = string> {
  calendar?: {
    getDefaultCalendarSync(): {
      addEventWithForm(e: {
        title: string
        startDate: Date
        endDate: Date
        location?: string
        notes?: string
      }): Promise<{ action: string }>
    }
    getCalendarPermissions?(writeOnly?: boolean): Promise<Grant>
    requestCalendarPermissions?(writeOnly?: boolean): Promise<Grant>
  }
  contacts?: {
    ContactField: { FULL_NAME: F; PHONES: F }
    getPermissionsAsync(): Promise<Grant>
    requestPermissionsAsync(): Promise<Grant>
    Contact: {
      presentCreateForm(c: {
        givenName: string
        familyName?: string
        phones?: { number: string }[]
      }): Promise<boolean>
      presentPicker(): Promise<{
        getDetails(
          fields: readonly F[],
        ): Promise<{ id?: string; fullName?: string | null; phones?: { number?: string }[] | null }>
      } | null>
      getAllDetails(
        fields: readonly F[],
        options?: { limit?: number; offset?: number },
      ): Promise<{ id?: string; fullName?: string | null; phones?: { number?: string }[] | null }[]>
    }
  }
  /** Android 日历使用只打开官方系统表单的本地 Expo 模块，无需读取整本日历。 */
  platform?: { presentCalendar(e: EventForm): Promise<boolean> }
}
export const missing = (): never => {
  throw new NativeIssue('unsupported')
}
export function input(s: unknown, size = 180, empty = false): string {
  if (typeof s !== 'string' || (!empty && !s.trim()) || s.length > size || s.includes('\0'))
    throw new NativeIssue('execution_failed', '输入内容不符合要求。')
  return s.trim()
}
export async function grant(get: () => Promise<Grant>, request: () => Promise<Grant>) {
  let p = await get()
  if (p.status === 'undetermined' && p.canAskAgain !== false) p = await request()
  if (!p.granted && p.status !== 'granted') throw new NativeIssue('permission_denied')
  return p
}
export function personal(get: () => PersonalHost) {
  let presenting = false
  const call = <T>(name: string, fn: (h: PersonalHost) => Promise<T>, editor = true) => {
    const h = get()
    return optional(name, h, async () => {
      if (h.active?.() === false) throw new NativeIssue('unavailable', '请在前台从按钮操作。')
      if (!editor) return fn(h)
      if (presenting) throw new NativeIssue('unavailable', '已有系统选择窗口。')
      presenting = true
      try {
        return await fn(h)
      } finally {
        presenting = false
      }
    })
  }
  return {
    calendar: {
      /** 示例：calendar.add({title:'会面',start:begins,end:ends})。打开系统编辑器，不自动写入。 */
      add(e: EventDraft) {
        return call('calendar.add', async (h) => {
          const title = input(e?.title),
            start = e.start instanceof Date ? +e.start : e.start,
            end = e.end instanceof Date ? +e.end : e.end
          if (
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(end) ||
            !Number.isFinite(new Date(start).getTime()) ||
            !Number.isFinite(new Date(end).getTime()) ||
            end <= start
          )
            throw new NativeIssue('execution_failed', '结束时间应晚于开始时间。')
          return (h.event ?? missing)({
            title,
            start,
            end,
            ...(e.location === undefined ? {} : { location: input(e.location, 500, true) }),
            ...(e.notes === undefined ? {} : { notes: input(e.notes, 3000, true) }),
          })
        })
      },
    },
    contacts: {
      /** 示例：contacts.pick()。只让用户挑一个联系人，不枚举通讯录。 */
      pick() {
        return call('contacts.pick', async (h) => {
          const result = await (h.pick ?? missing)()
          if (!result) throw new NativeIssue('cancelled')
          return result
        })
      },
      /** 示例：contacts.add({name:'示例',phone:'12345678'})。正文不记日志。 */
      add(c: ContactDraft) {
        return call('contacts.add', async (h) =>
          (h.add ?? missing)({
            name: input(c?.name),
            ...(c.familyName === undefined ? {} : { familyName: input(c.familyName) }),
            ...(c.phone === undefined ? {} : { phone: input(c.phone, 80) }),
          }),
        )
      },
      /** 示例：contacts.getAll({limit:50})。默认只要姓名，includePhones 显式选取电话；仅返回系统已授权范围。 */
      getAll(q: ContactQuery = {}) {
        return call(
          'contacts.getAll',
          async (h) => {
            if (
              !q ||
              (q.limit !== undefined && (!Number.isSafeInteger(q.limit) || q.limit < 1)) ||
              (q.offset !== undefined && (!Number.isSafeInteger(q.offset) || q.offset < 0))
            )
              throw new NativeIssue('execution_failed', '分页参数不正确。')
            return (h.list ?? missing)(q)
          },
          false,
        )
      },
    },
  }
}
