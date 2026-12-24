import { AppState, Platform } from '../../hardware/wireless/runtime.native.ts'
import { NativeIssue } from '../../platform/wechat.ts'
import { grant, missing, personal, type ExpoPersonalHost, type PersonalHost } from './core.ts'
export type { ContactDraft, ContactRow, ContactList, EventDraft, ExpoPersonalHost } from './core.ts'
let driver: () => PersonalHost = () => current({})
export function setExpoPersonalHost<F extends string = string>(value: ExpoPersonalHost<F> = {}) {
  const next = { ...value }
  driver = () => current(next)
  return { ok: true as const, value: undefined }
}
function map(
  v: { id?: string; fullName?: string | null; phones?: { number?: string }[] | null },
  phones: boolean,
) {
  return {
    ...(v.id ? { id: v.id } : {}),
    name: v.fullName ?? '',
    ...(phones
      ? {
          phones: (v.phones ?? [])
            .map((x) => x.number)
            .filter((x): x is string => typeof x === 'string'),
        }
      : {}),
  }
}
function current<F extends string>(h: ExpoPersonalHost<F>): PersonalHost {
  const c = h.contacts
  return {
    platform: Platform.OS,
    active: () => AppState.currentState === 'active',
    async event(e) {
      if (Platform.OS === 'android') {
        if (!h.platform?.presentCalendar) return missing()
        return (await h.platform.presentCalendar(e)) ? 'presented' : missing()
      }
      if (Platform.OS !== 'ios' || !h.calendar) return missing()
      const native = h.calendar
      if (!native.getCalendarPermissions || !native.requestCalendarPermissions) return missing()
      await grant(
        () => native.getCalendarPermissions!(true),
        () => native.requestCalendarPermissions!(true),
      )
      const r = await native
        .getDefaultCalendarSync()
        .addEventWithForm({
          title: e.title,
          startDate: new Date(e.start),
          endDate: new Date(e.end),
          location: e.location,
          notes: e.notes,
        })
      if (r.action === 'canceled' || r.action === 'deleted') throw new NativeIssue('cancelled')
      return r.action === 'saved' ? 'saved' : 'presented'
    },
    async add(v) {
      if (!c?.Contact.presentCreateForm) return missing()
      const ok = await c.Contact.presentCreateForm({
        givenName: v.name,
        familyName: v.familyName,
        ...(v.phone ? { phones: [{ number: v.phone }] } : {}),
      })
      if (!ok) throw new NativeIssue('cancelled')
      return 'saved'
    },
    async pick() {
      if (!c?.Contact.presentPicker) return missing()
      const p = await c.Contact.presentPicker()
      return p ? map(await p.getDetails([c.ContactField.FULL_NAME, c.ContactField.PHONES]), true) : null
    },
    async list(q) {
      if (!c?.Contact.getAllDetails) return missing()
      const p = await grant(
        () => c.getPermissionsAsync(),
        () => c.requestPermissionsAsync(),
      )
      const rows = await c.Contact.getAllDetails(
        q.includePhones
          ? [c.ContactField.FULL_NAME, c.ContactField.PHONES]
          : [c.ContactField.FULL_NAME],
        { limit: q.limit, offset: q.offset },
      )
      return {
        contacts: rows.map((v) => map(v, !!q.includePhones)),
        access:
          p.accessPrivileges === 'limited'
            ? 'limited'
            : p.accessPrivileges === 'all'
              ? 'all'
              : 'unknown',
      }
    },
  }
}
export const { calendar, contacts } = personal(() => driver())
