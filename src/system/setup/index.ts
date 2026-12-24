import { capabilityFailure, type Result } from '../../platform/capability.ts'
import type { NativeSystemServices } from './types.ts'
export type { NativeSystemServices, SystemDevice } from './types.ts'
export function setNativeSystemHosts<F extends string = string>(
  _options?: NativeSystemServices<F>,
): Result<void> {
  return capabilityFailure(
    'system.setup',
    'non-native',
    'unsupported',
    '网页与微信直接使用平台能力，无需绑定 Expo。',
  )
}
