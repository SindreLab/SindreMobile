// 原生可选依赖按项目注入；H5 / 微信入口不引用任何 RN 插件。
export type WirelessHost = {
  wifi?: {
    getCurrentWifiSSID(): Promise<string>
    /** iOS 公开系统确认界面，仅针对精确 SSID，不持久保存网络。 */
    connectToProtectedSSIDOnce?(ssid: string,password: string,isWEP: false,joinOnce: true): Promise<void>
  }
  /** Android 系统配对；支持 react-native-ble-manager 的公开接口，不从 BLE 已连接推断。 */
  pairing?: {
    start(options: { showAlert: false }): Promise<void>
    getBondedPeripherals(): Promise<readonly { id: string }[]>
    createBond(id: string): Promise<void>
  }
  iosPermissions?: {
    check(permission: `ios.permission.${'CAMERA' | 'MICROPHONE' | 'LOCATION_WHEN_IN_USE' | 'BLUETOOTH'}`): Promise<string>
    request(permission: `ios.permission.${'CAMERA' | 'MICROPHONE' | 'LOCATION_WHEN_IN_USE' | 'BLUETOOTH'}`): Promise<string>
  }
  /** 仅在用户显式操作且权限已确认后调用。请提供专门供本 SDK 使用的管理器。 */
  bluetooth?: () => NativeBleManager
}
type Device = { id: string; name?: string | null; localName?: string | null; rssi?: number | null }
/** 对齐 react-native-ble-plx 的公开数据对象。原生写入结果不一定包含写入值。 */
export type NativeGattCharacteristic = {
  deviceID: string; serviceUUID: string; uuid: string; value: string | null
  isReadable: boolean; isWritableWithResponse: boolean; isWritableWithoutResponse: boolean
  isNotifiable: boolean; isIndicatable: boolean
}
export type NativeBleManager = {
  state(): Promise<string>
  startDeviceScan(services: string[] | null, options: { allowDuplicates: boolean }, cb: (error: unknown, device: Device | null) => void): void | Promise<void>
  stopDeviceScan(): void | Promise<void>
  isDeviceConnected(id: string): Promise<boolean>
  connectToDevice(id: string, options: { autoConnect: false; timeout: number }): Promise<{ id: string }>
  cancelDeviceConnection(id: string): Promise<unknown>
  discoverAllServicesAndCharacteristicsForDevice?(id: string, transactionId?: string): Promise<{ id: string }>
  servicesForDevice?(id: string): Promise<readonly { deviceID: string; uuid: string; isPrimary: boolean }[]>
  characteristicsForDevice?(id: string, service: string): Promise<readonly NativeGattCharacteristic[]>
  readCharacteristicForDevice?(id: string, service: string, characteristic: string, transactionId?: string): Promise<NativeGattCharacteristic>
  writeCharacteristicWithResponseForDevice?(id: string, service: string, characteristic: string, value: string, transactionId?: string): Promise<NativeGattCharacteristic>
  writeCharacteristicWithoutResponseForDevice?(id: string, service: string, characteristic: string, value: string, transactionId?: string): Promise<NativeGattCharacteristic>
  monitorCharacteristicForDevice?(id: string, service: string, characteristic: string,
    cb: (error: unknown, value: NativeGattCharacteristic | null) => void, transactionId?: string): { remove(): void }
  cancelTransaction?(transactionId: string): Promise<void> | void
  onDeviceDisconnected(id: string, cb: (error: unknown, device: {id:string} | null) => void): {remove(): void}
}
let installed: Readonly<WirelessHost> | undefined
/** 应用启动时绑定一次；绑定不创建 BLE 管理器，不读 SSID，不申请权限。 */
export function setNativeWirelessHosts(host: WirelessHost): void {
  if (installed) throw new Error('无线宿主已初始化。')
  if (!host || typeof host !== 'object' ||
      host.pairing && (typeof host.pairing.start !== 'function' || typeof host.pairing.createBond !== 'function' ||
        typeof host.pairing.getBondedPeripherals !== 'function') ||
      host.wifi && typeof host.wifi.getCurrentWifiSSID !== 'function' ||
      host.iosPermissions && (typeof host.iosPermissions.check !== 'function' || typeof host.iosPermissions.request !== 'function') ||
      host.bluetooth && typeof host.bluetooth !== 'function') throw new TypeError('无线宿主接口不完整。')
  installed = Object.freeze({ ...host })
}
/** @internal */
export function hosts(): Readonly<WirelessHost> { return installed ?? {} }
