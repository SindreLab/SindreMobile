import {buildAssetStore} from './asset-store.ts'
/** 非 Expo 原生平台不创建文件或回退网络，下载会明确返回 unsupported。 */
export function createNativeModelStore(_options?:{sha256?:(bytes:Uint8Array)=>Promise<string>}){
  return buildAssetStore('UNKNOWN',()=>false,async()=>{}, {get:async()=>undefined,put:async()=>{},remove:async()=>false},async()=>false)
}
