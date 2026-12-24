import { native, wechat, NativeIssue } from '../../platform/wechat.ts'
import { missing, personal, type PersonalHost } from './core.ts'
export type { ContactDraft, ContactRow, ContactList, EventDraft, ExpoPersonalHost } from './core.ts'
function current(): PersonalHost {
  const c = wechat()
  if (c.platform === 'WEAPP')
    return {
      platform: c.platform,
      event: async (e) => {
        await native(
          c,
          'addPhoneCalendar',
          {
            title: e.title,
            startTime: Math.floor(e.start / 1000),
            endTime: Math.ceil(e.end / 1000),
            ...(e.location ? { location: e.location } : {}),
            ...(e.notes ? { description: e.notes } : {}),
          },
          { timeoutMs: 120000 },
        )
        return 'presented'
      },
      add: async (r) => {
        await native(
          c,
          'addPhoneContact',
          { firstName: r.name, lastName: r.familyName ?? '', mobilePhoneNumber: r.phone ?? '' },
          { timeoutMs: 120000 },
        )
        return 'presented'
      },
      pick: async () => {
        const r = await native<{ displayName?: string; phoneNumber?: string }>(
          c,
          'chooseContact',
          {},
          { timeoutMs: 120000 },
        )
        if (!r || (!r.displayName && !r.phoneNumber)) throw new NativeIssue('unavailable')
        return { name: r.displayName ?? '', ...(r.phoneNumber ? { phones: [r.phoneNumber] } : {}) }
      },
    }
  if (c.platform === 'H5')
    return {
      platform: c.platform,
      active: () => typeof document !== 'undefined' && document.visibilityState === 'visible',
      pick: async () => {
        const c = (
          typeof navigator === 'undefined'
            ? undefined
            : (navigator as Navigator & {
                contacts?: {
                  select(
                    p: string[],
                    o: { multiple: boolean },
                  ): Promise<{ name?: string[]; tel?: string[] }[]>
                }
              })
        )?.contacts
        if (!globalThis.isSecureContext || !c?.select) return missing()
        const rows = await c.select(['name', 'tel'], { multiple: false })
        return rows.length ? { name: rows[0].name?.[0] ?? '', phones: rows[0].tel ?? [] } : null
      },
    }
  return { platform: c.platform }
}
export function setExpoPersonalHost<F extends string = string>(
  _value?: import('./core.ts').ExpoPersonalHost<F>,
) {
  return {
    ok: false as const,
    reason: 'unsupported' as const,
    message: '此平台无需配置 Expo 系统入口。',
  }
}
export const { calendar, contacts } = personal(current)
