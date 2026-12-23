import { AppState, Linking, PermissionsAndroid, Platform } from 'react-native'
import { NativeIssue, optional } from '../../platform/wechat.ts'
export { AppState, Linking, PermissionsAndroid, Platform }
export function nativeCall<T>(name: string, operation: () => Promise<T>) {
  return optional(name, { platform: Platform.OS }, async () => {
    if (Platform.OS !== 'android' && Platform.OS !== 'ios') throw new NativeIssue('unsupported')
    return operation()
  })
}
