import { requireOptionalNativeModule } from 'expo'
import { openDeviceFileVault as openVault } from './device-vault.ts'
import type { DeviceVaultHost } from './device-vault.ts'
export type { DeviceFileVault, DeviceKeyStore, DeviceSealedFile, DeviceVaultHost } from './device-vault.ts'

/** 生成的 Expo 宿主自动接入设备托管；缺失模块或设备能力时明确返回不可用。 */
export function openDeviceFileVault(scope: string, host?: DeviceVaultHost | null) {
  return openVault(scope, host === undefined ? requireOptionalNativeModule<DeviceVaultHost>('SindreDeviceVault') : host)
}
