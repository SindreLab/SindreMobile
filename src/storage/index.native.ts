import {addBackup} from './backup.ts'
export {db,createDB} from './database.ts'
export type {Backup} from './backup.ts'
import { createNativeStores } from './core.ts'
export type { StorageValue, NativeStorageHosts } from './core.ts'

// 只在 Metro 原生入口解析 React Native。H5/微信不引入原生存储包。
const { Platform } = require('react-native') as { Platform: { OS: string } }
const native=createNativeStores(() => Platform.OS)
export const storage=addBackup(native.storage)
export const {secureStorage,setNativeStorageHosts}=native
