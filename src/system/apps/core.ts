import { NativeIssue, optional } from '../../platform/wechat.ts'
export type AppTarget = {
  id: string
  name: string
  androidPackage?: string
  iosScheme?: string
  webURL?: string
  storeURL?: string
  miniProgram?: string
}
export type AppCatalogue = { targets?: readonly AppTarget[]; version?: string }
export type Availability = 'visible' | 'not_installed' | 'unknown'
export type LinkResult = 'presented'
export const unsupported = (s?: string): never => {
  throw new NativeIssue('unsupported', s)
}
export const bad = (s: string): never => {
  throw new NativeIssue('execution_failed', s)
}
export type AppDriver = {
  platform: string
  active(): boolean
  version?(): { version: string | null; build: string | null }
  availability?(t: AppTarget): Promise<Availability>
  open?(t: AppTarget): Promise<void>
  url?(v: string): Promise<void>
  settings?(target?: AppTarget): Promise<void>
  install?(local: string): Promise<void>
  uninstall?(target: AppTarget): Promise<void>
  update?(): Promise<boolean>
  share?(s: string): Promise<{ ok: boolean; reason?: string }>
}
export type AppsHost = {
  application?: { nativeApplicationVersion: string | null; nativeBuildVersion: string | null }
  updates?: { isEnabled?: boolean; checkForUpdateAsync(): Promise<{ isAvailable: boolean }> }
  platform?: {
    appPresence(packageName: string): Promise<string>
    launchApp(packageName: string): Promise<boolean>
    appSettings(packageName: string): Promise<boolean>
    installWithUI(uri: string): Promise<boolean>
    uninstallWithUI(packageName: string): Promise<boolean>
  }
}
export function https(v: unknown): string {
  if (typeof v !== 'string' || v.length > 4096) return bad('请提供 HTTPS 链接。')
  let u: URL
  try {
    u = new URL(v)
  } catch {
    return bad('链接无效。')
  }
  if (u.protocol !== 'https:' || !u.hostname || u.username || u.password)
    return bad('仅接受无内嵌凭据的 HTTPS 链接。')
  return u.href
}
function item(v: AppTarget): AppTarget {
  if (
    !v ||
    typeof v.id !== 'string' ||
    !/^[A-Za-z0-9][\w.-]{0,100}$/.test(v.id) ||
    typeof v.name !== 'string' ||
    !v.name.trim() ||
    v.name.length > 100
  )
    return bad('应用目标缺少 ID 或名称。')
  if (v.androidPackage !== undefined && !/^[A-Za-z][\w]*(\.[A-Za-z][\w]*)+$/.test(v.androidPackage))
    return bad('Android 包名不正确。')
  if (
    v.iosScheme !== undefined &&
    (!/^[a-z][a-z0-9+.-]{1,60}$/.test(v.iosScheme) ||
      ['file', 'data', 'javascript', 'tel', 'sms', 'http', 'https', 'intent', 'content'].includes(
        v.iosScheme,
      ))
  )
    return bad('请填写目标应用声明的专用 scheme。')
  if (v.miniProgram !== undefined && !/^wx[0-9a-f]{16}$/i.test(v.miniProgram))
    return bad('微信小程序 AppID 无效。')
  return {
    id: v.id,
    name: v.name.trim(),
    androidPackage: v.androidPackage,
    iosScheme: v.iosScheme,
    miniProgram: v.miniProgram,
    ...(v.webURL ? { webURL: https(v.webURL) } : {}),
    ...(v.storeURL ? { storeURL: https(v.storeURL) } : {}),
  }
}
export function appsFor(driver: () => AppDriver) {
  let targets = new Map<string, AppTarget>(),
    version: string | undefined
  function target(id: string) {
    const t = targets.get(id)
    if (!t) throw new NativeIssue('unavailable', '应用不在宿主声明的目标列表中。')
    return t
  }
  function call<T>(key: string, act: (h: AppDriver) => Promise<T>, needsUI = false) {
    const h = driver()
    return optional('apps.' + key, h, async () => {
      if (needsUI && !h.active()) throw new NativeIssue('unavailable', '请在前台点击操作。')
      return act(h)
    })
  }
  return {
    /** 例如 apps.configure({targets:[{id:'reader',name:'阅读器',androidPackage:'org.example.reader'}]})。不扫描整机。 */
    configure(cfg: AppCatalogue = {}) {
      const next = new Map<string, AppTarget>()
      for (const t of cfg.targets ?? []) {
        const e = item(t)
        if (next.has(e.id)) bad('应用 ID 重复。')
        next.set(e.id, e)
      }
      if (
        cfg.version !== undefined &&
        (typeof cfg.version !== 'string' || !cfg.version.trim() || cfg.version.length > 100)
      )
        bad('应用版本无效。')
      targets = next
      version = cfg.version
    },
    find(name: string) {
      return call('find', async () => {
        if (typeof name !== 'string' || !name.trim()) bad('请输入名称或 ID。')
        const q = name.toLowerCase().trim()
        return [...targets.values()]
          .filter((t) => t.name.toLowerCase().includes(q) || t.id.toLowerCase().includes(q))
          .map((t) => ({ ...t }))
      })
    },
    getInfo(id: string) {
      return call('info', async (h) => {
        const t = target(id)
        return { ...t, availability: (await h.availability?.(t)) ?? ('unknown' as Availability) }
      })
    },
    isInstalled(id: string) {
      return call(
        'installed',
        async (h) => (await h.availability?.(target(id))) ?? ('unknown' as Availability),
      )
    },
    getInstalled() {
      return call('list', async (h) => {
        const visible: AppTarget[] = [],
          unknown: string[] = []
        for (const t of targets.values()) {
          const v = await h.availability?.(t)
          if (v === 'visible') visible.push({ ...t })
          else if (v !== 'not_installed') unknown.push(t.id)
        }
        return { visible, unknown, scope: 'declared-targets' as const }
      })
    },
    getVersion() {
      return call('version', async (h) => {
        const v = h.version?.() ?? { version: version ?? null, build: null }
        if (!v.version && !v.build) throw new NativeIssue('unavailable', '宿主没有提供版本信息。')
        return v
      })
    },
    open(id: string) {
      return call(
        'open',
        async (h) => {
          const t = target(id)
          if (!h.open) return unsupported()
          await h.open(t)
          return 'presented' as const
        },
        true,
      )
    },
    openURL(url: string) {
      return call(
        'openURL',
        async (h) => {
          const u = https(url)
          await (h.url ?? unsupported)(u)
          return 'presented' as const
        },
        true,
      )
    },
    openStore(id: string) {
      return call(
        'openStore',
        async (h) => {
          const t = target(id)
          if (!t.storeURL) throw new NativeIssue('unavailable', '未配置该目标的官方商店链接。')
          if (!h.url) return unsupported()
          await h.url(t.storeURL)
          return 'presented' as const
        },
        true,
      )
    },
    openSettings(id?: string) {
      return call(
        'settings',
        async (h) => {
          if (!h.settings) return unsupported()
          await h.settings(id === undefined ? undefined : target(id))
          return 'presented' as const
        },
        true,
      )
    },
    share(text: string) {
      return call(
        'share',
        async (h) => {
          if (!h.share) return unsupported()
          if (typeof text !== 'string' || !text.trim()) bad('分享内容为空。')
          const r = await h.share(text)
          if (!r.ok)
            throw new NativeIssue(
              r.reason === 'cancelled'
                ? 'cancelled'
                : r.reason === 'unsupported'
                  ? 'unsupported'
                  : 'unavailable',
            )
          return 'presented' as const
        },
        true,
      )
    },
    install(uri: string) {
      return call(
        'install',
        async (h) => {
          if (typeof uri !== 'string' || !/^content:\/\/[a-z\d._-]+\/[^\s\0]+$/i.test(uri))
            bad('只接受从文件选择器获得的本地 content URI。')
          if (!h.install) return unsupported()
          await h.install(uri)
          return 'presented' as const
        },
        true,
      )
    },
    uninstall(id: string) {
      return call(
        'uninstall',
        async (h) => {
          if (!h.uninstall) return unsupported()
          await h.uninstall(target(id))
          return 'presented' as const
        },
        true,
      )
    },
    checkUpdate() {
      return call('update', async (h) => {
        if (!h.update) return unsupported()
        return { available: await h.update(), kind: 'runtime-update' as const }
      })
    },
  }
}
