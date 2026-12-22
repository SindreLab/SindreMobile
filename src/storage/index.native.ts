import { createNativeStores } from './core.ts'
export type { StorageValue, NativeStorageHosts } from './core.ts'

// 只在 Metro 原生入口解析 React Native。H5/微信不引入原生存储包。
const { Platform } = require('react-native') as { Platform: { OS: string } }
export const { storage, secureStorage, setNativeStorageHosts } = createNativeStores(() => Platform.OS)
