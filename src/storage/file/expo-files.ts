/** 锁定宿主已有的模块；导入 SDK 不弹窗、不碰用户文件、不创建缓存。 */
export interface ExpoFiles {
  Paths: { readonly cache: unknown }
  File: {
    new (directory: unknown, name: string): CacheFile
    pickFileAsync(initialUri: undefined, mime: string): Promise<{ uri: string; name: string; size?: number }>
  }
}
export interface CacheFile {
  readonly uri: string
  create(options: { overwrite: false }): void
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
