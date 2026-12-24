import { createMap } from './core.ts'
import { NativeIssue } from '../platform/wechat.ts'
export { markerURL,routeURL,searchURL,getDistance } from './core.ts'
export type { Place,RouteMode } from './core.ts'
export const map=createMap(()=>({platform:'NATIVE',openHTTPS:async url=>{
  const {AppState,Linking}=require('react-native') as {AppState:{currentState:string};Linking:{openURL:(s:string)=>Promise<unknown>}}
  if(AppState.currentState!=='active')throw new NativeIssue('unavailable','请回到应用前台再打开地图。')
  await Linking.openURL(url)
}}))
