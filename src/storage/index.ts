import {addBackup} from './backup.ts'
export {db,createDB} from './database.ts'
export type {Backup} from './backup.ts'
import { capabilityFailure, type Result } from '../platform/capability.ts'
import { createStore, jsonCodec, secretCodec, type NativeStorageHosts } from './core.ts'
export type { StorageValue, NativeStorageHosts } from './core.ts'

type WxError = { errMsg?: string }
type WxResult<T> = { key: string; success(value: T): void; fail(error: WxError): void }
interface WeChatStorage {
  getStorage(options: WxResult<{ data: unknown }>): void
  setStorage(options: WxResult<void> & { data: string }): void
  removeStorage(options: WxResult<void>): void
}
declare const wx: Partial<WeChatStorage> | undefined

const inWeChat = () => typeof wx !== 'undefined' && wx !== null &&
  (typeof window === 'undefined' || typeof document === 'undefined' ||
    typeof wx.getStorage === 'function')
const platform = () => inWeChat() ? 'WEAPP' :
  typeof window !== 'undefined' && typeof document !== 'undefined' ? 'H5' : 'UNKNOWN'

export const storage = addBackup(createStore('storage', () => ({
  platform: platform(),
  open() {
    if (inWeChat()) {
      const host = wx!
      if (!host.getStorage || !host.setStorage || !host.removeStorage) return
      const api = host as WeChatStorage
      return {
        getItem: key => new Promise((resolve, reject) => api.getStorage({
          key, success: ({ data }) => typeof data === 'string' ? resolve(data) : reject(new Error('无效数据')),
          fail: err => err?.errMsg === 'getStorage:fail data not found' ? resolve(null) : reject(err),
        })),
        setItem: (key, data) => new Promise((resolve, reject) =>
          api.setStorage({ key, data, success: resolve, fail: reject })),
        removeItem: key => new Promise((resolve, reject) => api.removeStorage({
          key, success: resolve,
          fail: err => err?.errMsg === 'removeStorage:fail data not found' ? resolve() : reject(err),
        })),
      }
    }
    if (platform() === 'H5') return window.localStorage
  },
}), jsonCodec))

/** 不使用 Web Crypto、localStorage、微信普通缓存或内存来替代原生凭据库。 */
export const secureStorage = createStore('storage.secure', () => ({ platform: platform(), open: () => undefined }), secretCodec)

/** 仅 Metro 原生入口接受绑定。H5/小程序不会误用外部对象提供安全存储。 */
export function setNativeStorageHosts(_hosts: NativeStorageHosts = {}): Result<void> {
  return capabilityFailure('storage', platform(), 'unsupported', '存储宿主只能在 Android/iOS 原生入口绑定。')
}
