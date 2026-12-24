import {createFileActions,wechatRead} from './operations.ts'
import Taro from '@tarojs/taro'
const platform=()=>process.env.TARO_ENV==='weapp'?'WEAPP':typeof document!=='undefined'?'H5':'UNKNOWN'
export const fileActions=createFileActions(platform,async(file,limit,signal)=>{
  if(platform()!=='WEAPP'||typeof Taro.getFileSystemManager!=='function')throw Object.assign(new Error('not supported'),{name:'NotSupportedError'})
  return wechatRead(Taro.getFileSystemManager() as unknown as Parameters<typeof wechatRead>[0])(file,limit,signal)
})
