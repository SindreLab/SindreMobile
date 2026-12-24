import { createMap } from './core.ts'
import { native, NativeIssue, wechat } from '../platform/wechat.ts'
export { markerURL,routeURL,searchURL,getDistance } from './core.ts'
export type { Place,RouteMode } from './core.ts'
export const map=createMap(()=>{
  const env=wechat()
  if(env.platform==='WEAPP')return {platform:'WEAPP',pick:async()=>{const p=await native<{name:string;latitude:number;longitude:number}>(env,'chooseLocation',{},{timeoutMs:120000});return {name:p.name,latitude:p.latitude,longitude:p.longitude,crs:'GCJ02' as const}},place:async p=>{await native(env,'openLocation',{latitude:p.latitude,longitude:p.longitude,name:p.name,scale:16},{timeoutMs:120000})}}
  if(typeof document!=='undefined'&&typeof window!=='undefined')return {platform:'H5',openHTTPS:async url=>{
    if(document.visibilityState==='hidden'||navigator.userActivation?.isActive===false)throw new NativeIssue('unavailable','请在前台点击打开地图。')
    window.location.assign(url)
  }}
  return {platform:'UNKNOWN'}
})
