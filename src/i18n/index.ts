import { createState } from '../state/index.ts'
type Form = string | Partial<Record<Intl.LDMLPluralRule, string>>
export type Dictionary = Readonly<Record<string, Form>>
function tag(v: string) {
  try {
    if (typeof v !== 'string' || v.length > 64 || !/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/.test(v))
      throw Error()
    return typeof Intl !== 'undefined' && typeof Intl.getCanonicalLocales === 'function'
      ? Intl.getCanonicalLocales(v)[0]
      : v
  } catch {
    throw Error('无效的语言标签。')
  }
}
/** 应用自带词典，缺 key 时返回 key；不联网、不自动下载，不把插值当 HTML。数字/日期/复数使用官方 Intl。 */
export function createI18n(
  dictionaries: Readonly<Record<string, Dictionary>> = {},
  initial = 'zh-CN',
  fallback = 'zh-CN',
) {
  const lang = createState(tag(initial)),
    version = createState(0),
    fallbackTag = tag(fallback),
    registry = new Map<string, Dictionary>()
  function add(locale: string, values: Dictionary) {
    const key = tag(locale)
    if (!values || typeof values !== 'object' || Array.isArray(values))
      throw Error('词典必须为键值对象。')
    const copy: Record<string, Form> = Object.create(null)
    for (const [k, f] of Object.entries(values)) {
      if (!k || k.length > 160) throw Error('词条名称无效。')
      if (typeof f === 'string') {
        copy[k] = f
        continue
      }
      if (!f || typeof f !== 'object' || typeof f.other !== 'string')
        throw Error('复数词条必须提供 other。')
      const forms: Partial<Record<Intl.LDMLPluralRule, string>> = {}
      for (const r of ['zero', 'one', 'two', 'few', 'many', 'other'] as const)
        if (typeof f[r] === 'string') forms[r] = f[r]
      copy[k] = Object.freeze(forms)
    }
    registry.set(key, Object.freeze(Object.assign(Object.create(null), registry.get(key), copy)))
    version.set((n) => n + 1)
  }
  for (const [k, d] of Object.entries(dictionaries)) add(k, d)
  const candidates = (locale: string) => [
    ...new Set([locale, locale.split('-')[0], fallbackTag, fallbackTag.split('-')[0]]),
  ]
  return {
    add,
    getLanguage: lang.get,
    getVersion: version.get,
    subscribe: version.subscribe,
    setLanguage: (locale: string) => {
      const k = tag(locale)
      if (lang.get() !== k) {
        lang.set(k)
        version.set((n) => n + 1)
      }
      return k
    },
    t(key: string, vars: Readonly<Record<string, string | number>> = {}) {
      for (const loc of candidates(lang.get())) {
        const d = registry.get(loc)
        if (!d || !Object.hasOwn(d, key)) continue
        const f = d[key],
          word =
            typeof f === 'string'
              ? f
              : (f[
                  typeof vars.count === 'number' &&
                  typeof Intl !== 'undefined' &&
                  typeof Intl.PluralRules === 'function'
                    ? new Intl.PluralRules(loc).select(vars.count)
                    : 'other'
                ] ?? f.other)
        if (typeof word === 'string')
          return word.replace(/\{([a-zA-Z_][\w]*)\}/g, (whole, k: string) =>
            Object.hasOwn(vars, k) ? String(vars[k]) : whole,
          )
      }
      return key
    },
    number: (n: number, options?: Intl.NumberFormatOptions) =>
      typeof Intl !== 'undefined' && typeof Intl.NumberFormat === 'function'
        ? new Intl.NumberFormat(lang.get(), options).format(n)
        : String(n),
    date: (n: Date | number, options?: Intl.DateTimeFormatOptions) =>
      typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function'
        ? new Intl.DateTimeFormat(lang.get(), options).format(n)
        : new Date(n).toISOString(),
  }
}
export const i18n = createI18n()
