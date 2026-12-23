import { createLocation, expoPosition, type ExpoLocationHost } from './fix.ts'
import type { Result } from '../../platform/capability.ts'
export type { LocationFix, ExpoLocationHost } from './fix.ts'

let host: ExpoLocationHost | undefined
/** 应用启动时可绑定一次 expo-location；绑定不申请权限，不读取坐标。无参数解除绑定。 */
export function setExpoLocationHost(api?: ExpoLocationHost): Result<void> {
  host = api
  return { ok: true, value: undefined }
}

export const location = createLocation(() => ({
  platform: 'NATIVE',
  read: host ? expoPosition(host, () => require('react-native').AppState.currentState === 'active') : undefined,
}))
