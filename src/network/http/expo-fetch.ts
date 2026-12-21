type ModuleId = 'expo/package.json' | 'expo/fetch'
type ExpoModule = { fetch?: typeof fetch }

/** 仅允许与 P0 原生宿主锁文件一致、审过重定向实现的 Expo 版本。 */
export const supportedExpoVersion = '58.1.4'
export function loadExpoFetch(read?: (id: ModuleId) => unknown): typeof fetch | undefined {
  try {
    // Metro 支持 try 内的可选依赖；无 Expo 不会加载 Taro，也不回退到全局 fetch。
    const identity = (read ? read('expo/package.json') : require('expo/package.json')) as { version?: string }
    if (identity?.version !== supportedExpoVersion) return
    const api = (read ? read('expo/fetch') : require('expo/fetch')) as ExpoModule
    return typeof api?.fetch === 'function' ? api.fetch : undefined
  } catch { return undefined }
}
