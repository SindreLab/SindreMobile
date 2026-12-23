import { requirePermission } from '../../system/permission/index.native.ts'
import { hosts } from '../wireless/index.ts'
import { Linking, Platform, nativeCall } from '../wireless/runtime.native.ts'
import { checkedText, NativeIssue } from '../../platform/wechat.ts'
import type { WifiConnection } from './index.ts'
export type { WifiConnection } from './index.ts'

async function read():Promise<WifiConnection|null> {
  const driver=hosts().wifi
  if (!driver) throw new NativeIssue('unsupported','此应用未接入原生 Wi-Fi 名称读取。')
  await requirePermission('location')
  let name:string,timer:ReturnType<typeof setTimeout>|undefined
  try {
    name=await Promise.race([driver.getCurrentWifiSSID(),new Promise<never>((_,no)=>{
      timer=setTimeout(()=>no(new NativeIssue('unavailable','读取 Wi-Fi 名称超时。')),5000)
    })])
  } catch(cause) {
    const code=typeof cause==='object' && cause ? (cause as {code?:string}).code : undefined
    if(code && ['locationPermissionDenied','locationPermissionRestricted','locationPermissionMissing'].includes(code)) throw new NativeIssue('permission_denied')
    throw new NativeIssue('unavailable','系统没有提供当前 Wi-Fi 名称。')
  } finally { clearTimeout(timer) }
  if(typeof name!=='string' || !name.length || name==='<unknown ssid>') throw new NativeIssue('unavailable','系统没有提供当前 Wi-Fi 名称。')
  return {ssid:name}
}
let joining=false
async function join(ssid:string,password:string):Promise<WifiConnection> {
  checkedText(ssid,'请输入要连接的 Wi-Fi 名称。')
  if(typeof password!=='string')throw new NativeIssue('execution_failed','请提供密码；开放网络传空字符串。')
  const driver=hosts().wifi
  if(Platform.OS!=='ios'||!driver?.connectToProtectedSSIDOnce)
    throw new NativeIssue('unsupported','请通过系统 Wi-Fi 设置选择网络，再用 isConnected 检查。')
  if(joining)throw new NativeIssue('unavailable','上一次连接尚未完成，请勿重复提交。')
  joining=true
  let timer:ReturnType<typeof setTimeout>|undefined
  const attempt=(async()=>{
    await requirePermission('location') // 可验证读取是连接前提；不自动申请定位。
    await driver.connectToProtectedSSIDOnce!(ssid,password,false,true)
    const verified=await read()
    if(verified?.ssid!==ssid)throw new NativeIssue('unavailable','系统已返回，但没有确认连接到指定 Wi-Fi。')
    return verified
  })().catch((cause:unknown)=>{
    if(cause instanceof NativeIssue)throw cause
    const code=cause && typeof cause==='object' ? (cause as {code?:string}).code : undefined
    if(code==='userDenied')throw new NativeIssue('cancelled')
    throw new NativeIssue('unavailable','未确认连接，未自动重试。')
  }).finally(()=>{joining=false})
  // 放弃 UI 等待不能撤销系统弹窗。在原操作结束前禁止再提一次。
  try { return await Promise.race([attempt,new Promise<never>((_,no)=>{
    timer=setTimeout(()=>no(new NativeIssue('unavailable','系统暂未返回，请稍后检查连接状态。')),30_000)
  })]) } finally { clearTimeout(timer) }
}
export const wifi={
  getConnected:()=>nativeCall('wifi.getConnected',read),
  isConnected:(ssid:string)=>nativeCall('wifi.isConnected',async()=>{
    checkedText(ssid,'请输入要检查的 Wi-Fi 名称。'); return (await read())?.ssid===ssid
  }),
  connect:(ssid:string,password:string)=>nativeCall('wifi.connect',()=>join(ssid,password)),
  openSettings:()=>nativeCall('wifi.openSettings',async()=>{
    if(Platform.OS!=='android') throw new NativeIssue('unsupported','iOS 不提供公开的 Wi-Fi 设置直达入口。请打开设置 > 无线局域网。')
    await Linking.sendIntent('android.settings.WIFI_SETTINGS')
  }),
}
