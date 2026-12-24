import type { MobileFile } from './reference.ts'

/** 只保存当前会话授权的文件对象，不从外部提供的路径重新打开文件。 */
export interface ReadableFile {
  open(mode: 'r'): { readBytes(length: number): Promise<Uint8Array>; close(): void }
}
const grants = new WeakMap<MobileFile, { file: ReadableFile; name: string; size?: number }>()
export function grantFile(ref: MobileFile, file: ReadableFile): MobileFile {
  grants.set(ref, { file, name: ref.name, size: ref.size })
  return ref
}
export function grantedFile(ref: MobileFile) { return grants.get(ref) }

/** 锁定宿主已有的模块；导入 SDK 不弹窗、不碰用户文件、不创建缓存。 */
export interface ExpoFiles {
  Paths: { readonly cache: unknown }
  File: {
    new (directory: unknown, name: string): CacheFile
    pickFileAsync(initialUri: undefined, mime: string): Promise<ReadableFile & { uri: string; name: string; size?: number }>
  }
}
export interface CacheFile {
  readonly uri: string
  create(options: { overwrite: false }): void
  open(mode: 'r'): ReturnType<ReadableFile['open']>
  open(mode: 'w'): { writeBytes(bytes: Uint8Array): Promise<void>; close(): void }
  delete(): void
}
export function loadExpoFiles(): ExpoFiles | undefined {
  try {
    if (require('expo-file-system/package.json').version !== '58.0.18') return
    const fs = require('expo-file-system') as ExpoFiles
    if (typeof fs.File === 'function' && typeof fs.File.pickFileAsync === 'function' && fs.Paths) return fs
  } catch { /* 无原生宿主时由入口返回 unsupported。 */ }
}
