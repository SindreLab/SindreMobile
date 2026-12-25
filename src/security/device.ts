/** 非原生平台不会创建替代密钥；测试或自有宿主可显式提供同等安全的驱动。 */
export { openDeviceFileVault } from './device-vault.ts'
export type { DeviceFileVault, DeviceKeyStore, DeviceSealedFile, DeviceVaultHost } from './device-vault.ts'
