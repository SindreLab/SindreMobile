import { NativeIssue } from '../../platform/wechat.ts'

/** 系统往返所需的最小宿主能力；不会让公共的无原生依赖类型检查要求安装 RN。 */
export type SettingsAppState = {
  // RN 0.88 在原生状态尚未初始化时还可能返回 undefined；未知仍不视为前台。
  currentState: string | null | undefined
  addEventListener(type: 'change', listener: (next: string) => void): { remove(): void }
}

/** 复用系统设置往返逻辑；成功展示页面不代表用户改变了设置或授予了权限。 */
export async function afterSettingsReturn<T>(
  appState: SettingsAppState,
  show: () => Promise<unknown>,
  read: () => Promise<T>,
  { timeoutMs = 90_000, signal }: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  if (appState.currentState !== 'active') throw new NativeIssue('unavailable', '请在应用前台点击设置。')
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000)
    throw new NativeIssue('execution_failed', '等待时间不在支持范围。')
  if (signal?.aborted) throw new NativeIssue('cancelled')
  let away = false
  let returned!: () => void
  const resumed = new Promise<void>(resolve => { returned = resolve })
  // inactive 不能证明用户离开过应用，只认 background → active。
  const sub = appState.addEventListener('change', next => {
    if (next === 'background') away = true
    else if (next === 'active' && away) returned()
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort = () => {}
  try {
    const stopped = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new NativeIssue('unavailable', '尚未确认返回应用，可稍后重新检查。')), timeoutMs)
      abort = () => reject(new NativeIssue('cancelled'))
      signal?.addEventListener('abort', abort, { once: true })
    })
    await Promise.race([Promise.all([show(), resumed]), stopped])
    if (signal?.aborted) throw new NativeIssue('cancelled')
    return await read()
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    sub.remove()
  }
}
