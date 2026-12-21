import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'

export type StorageValue = string | number | boolean | null | readonly StorageValue[] |
  { readonly [key: string]: StorageValue }

type MaybePromise<T> = T | Promise<T>
export interface StorageBackend {
  getItem(key: string): MaybePromise<string | null>
  setItem(key: string, value: string): MaybePromise<void>
  removeItem(key: string): MaybePromise<void>
}
export interface NativeStorageHosts {
  keyValue?: {
    getItem(key: string): Promise<string | null>
    setItem(key: string, value: string): Promise<void>
    removeItem(key: string): Promise<void>
  }
  secureStore?: {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY?: number
    isAvailableAsync(): Promise<boolean>
    getItemAsync(key: string, options: SecureOptions): Promise<string | null>
    setItemAsync(key: string, value: string, options: SecureOptions): Promise<void>
    deleteItemAsync(key: string, options: SecureOptions): Promise<void>
  }
}
type SecureOptions = { keychainAccessible?: number }
type Scope = 'storage' | 'storage.secure'
type Location = {
  platform: 'WEAPP' | 'H5' | 'RN' | 'UNKNOWN'
  open(): MaybePromise<StorageBackend | undefined>
  unavailable?: true
}
type Codec<T> = {
  prefix: string
  keyError: string
  validKey(key: string): boolean
  encode(value: T): string
  decode(value: string): T
}
export const jsonCodec: Codec<StorageValue> = {
  prefix: 'sindremobile.kv.',
  keyError: '存储键须为非空文本。',
  validKey: key => key.trim().length > 0,
  encode(value) {
    return JSON.stringify(value, (_key, part: unknown) => {
      if (part === null || typeof part === 'string' || typeof part === 'boolean' ||
          (typeof part === 'number' && Number.isFinite(part)) || Array.isArray(part)) return part
      if (part && typeof part === 'object' &&
          [null, Object.prototype].includes(Object.getPrototypeOf(part))) return part
      throw new TypeError('JSON 数据无效')
    })
  },
  decode: value => JSON.parse(value) as StorageValue,
}
export const secretCodec: Codec<string> = {
  prefix: 'sindremobile.secure.',
  keyError: '安全存储键须为非空英文、数字、点、下划线或连字符。',
  validKey: key => /^[a-zA-Z0-9._-]+$/.test(key),
  encode(value) {
    if (typeof value !== 'string') throw new TypeError('安全存储值须为文本')
    return value
  },
  decode: value => value,
}

export function createStore<T>(scope: Scope, locate: () => Location, codec: Codec<T>) {
  const fail = <R>(platform: Location['platform'], reason: Reason, message: string) =>
    capabilityFailure<R>(scope, platform, reason, message)
  const label = scope === 'storage.secure' ? '安全存储' : '本地存储'
  async function run<R>(key: string, action: (store: StorageBackend, key: string) => MaybePromise<R>): Promise<Result<R>> {
    let platform: Location['platform'] = 'UNKNOWN'
    try {
      const target = locate()
      platform = target.platform
      if (typeof key !== 'string' || !codec.validKey(key))
        return fail(platform, 'execution_failed', codec.keyError)
      const store = await target.open()
      if (!store) return target.unavailable
        ? fail(platform, 'unavailable', '原生' + label + '尚未接入或当前不可用。')
        : fail(platform, 'unsupported', '当前平台不提供' + label + '。')
      return { ok: true, value: await action(store, codec.prefix + key) }
    } catch (error) {
      const name = (error as { name?: string } | null)?.name
      if (name === 'SecurityError' || name === 'NotAllowedError')
        return fail(platform, 'permission_denied', '当前环境禁止访问' + label + '。')
      // 不记录键、值或宿主异常原文（即便错误原文包含敏感数据）。
      return fail(platform, 'execution_failed', label + '操作失败，请检查数据格式或系统状态。')
    }
  }

  return {
    /** 可以用来决定是否展示入口；设备锁定、配额和系统策略仍可能影响单次操作。 */
    async isAvailable(): Promise<boolean> {
      try { return Boolean(await locate().open()) } catch { return false }
    },
    /** 没有该键时返回成功的 undefined；不与 null、空串或失败混淆。 */
    get<V extends T = T>(key: string): Promise<Result<V | undefined>> {
      return run(key, async (store, name) => {
        const value = await store.getItem(name)
        if (value === null) return undefined
        if (typeof value !== 'string') throw new TypeError('宿主没有返回文本')
        return codec.decode(value) as V
      })
    },
    /** 仅覆盖这个键；不会写入其他存储、更不会退回明文。 */
    set(key: string, value: T): Promise<Result<void>> {
      return run(key, (store, name) => store.setItem(name, codec.encode(value)))
    },
    /** 只移除此键；不会清空应用其它数据。 */
    remove(key: string): Promise<Result<void>> {
      return run(key, (store, name) => store.removeItem(name))
    },
  }
}

/** 仅由原生入口创建；不在共享入口或模块初始化期间加载自选原生依赖。 */
export function createNativeStores(getOS: () => string) {
  let hosts: NativeStorageHosts = {}
  const isMobile = (os: string) => os === 'android' || os === 'ios'
  function setNativeStorageHosts(options: NativeStorageHosts = {}): Result<void> {
    if (!isMobile(getOS()))
      return capabilityFailure('storage', 'RN', 'unsupported', '本地存储宿主只在 Android 或 iOS 启用。')
    if (!options || typeof options !== 'object')
      return capabilityFailure('storage', 'RN', 'execution_failed', '存储宿主配置须为对象。')
    hosts = { keyValue: options.keyValue, secureStore: options.secureStore }
    return { ok: true, value: undefined }
  }

  const storage = createStore('storage', () => ({
    platform: 'RN',
    unavailable: isMobile(getOS()) ? true : undefined,
    open() {
      const host = hosts.keyValue
      if (host && isMobile(getOS()) && typeof host.getItem === 'function' &&
          typeof host.setItem === 'function' && typeof host.removeItem === 'function') return host
    },
  }), jsonCodec)

  const secureStorage = createStore('storage.secure', () => ({
    platform: 'RN',
    unavailable: isMobile(getOS()) ? true : undefined,
    async open() {
      const os = getOS(), host = hosts.secureStore
      if (!isMobile(os) || !host || typeof host.isAvailableAsync !== 'function' ||
          typeof host.getItemAsync !== 'function' || typeof host.setItemAsync !== 'function' ||
          typeof host.deleteItemAsync !== 'function') return
      // 此 Keychain 常量仅 iOS 导出。Android 依照官方 SecureStore 默认的 Keystore 存储行为。
      const protection = host.WHEN_UNLOCKED_THIS_DEVICE_ONLY
      if (os === 'ios' && !Number.isInteger(protection)) return
      if (!await host.isAvailableAsync()) return
      const options = os === 'ios' ? { keychainAccessible: protection } : {}
      return {
        getItem: key => host.getItemAsync(key, options),
        setItem: (key, value) => host.setItemAsync(key, value, options),
        removeItem: key => host.deleteItemAsync(key, options),
      }
    },
  }), secretCodec)

  return { storage, secureStorage, setNativeStorageHosts }
}
