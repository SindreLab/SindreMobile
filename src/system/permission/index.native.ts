import { hosts } from '../../hardware/wireless/index.ts'
import { AppState, Linking, PermissionsAndroid as android, Platform, nativeCall } from '../../hardware/wireless/runtime.native.ts'
import { NativeIssue } from '../../platform/wechat.ts'
import type { PermissionName, PermissionStatus } from './index.ts'
export type { PermissionName, PermissionStatus } from './index.ts'

const iosNames = { camera:'ios.permission.CAMERA', microphone:'ios.permission.MICROPHONE',
  location:'ios.permission.LOCATION_WHEN_IN_USE', bluetooth:'ios.permission.BLUETOOTH' } as const
const refused = new Set<PermissionName>()
let prompting = false
const status = (state:PermissionStatus['state'],next:PermissionStatus['next']):PermissionStatus => ({state,next,source:'system'})
function valid(name:PermissionName) {
  if (!Object.hasOwn(iosNames,name)) throw new NativeIssue('unsupported')
}
function androidNames(name:PermissionName) {
  const p=android.PERMISSIONS
  if (name==='bluetooth') return Number(Platform.Version)>=31 ? [p.BLUETOOTH_SCAN,p.BLUETOOTH_CONNECT] : [p.ACCESS_FINE_LOCATION]
  return name==='location' && Number(Platform.Version)>=31 ? [p.ACCESS_COARSE_LOCATION,p.ACCESS_FINE_LOCATION] :
    [name==='camera'?p.CAMERA:name==='microphone'?p.RECORD_AUDIO:p.ACCESS_FINE_LOCATION]
}
function iosStatus(value:string) {
  if (value==='granted') return status('granted','none')
  if (value==='blocked') return status('denied','open_settings')
  if (value==='denied') return status('unknown','request') // 宿主不能区分未问与可再申请。
  if (value==='unavailable') throw new NativeIssue('unsupported','系统没有提供这个权限，或 App 未包含对应处理器。')
  throw new NativeIssue('unavailable','无法确认完整授权。')
}
async function read(name:PermissionName):Promise<PermissionStatus> {
  valid(name)
  let result:PermissionStatus
  if (Platform.OS==='android') {
    const permissions=androidNames(name)
    if (permissions.some(value=>!value)) throw new NativeIssue('unsupported')
    result=(await Promise.all(permissions.map(p=>android.check(p)))).every(value=>value===true) ?
      status('granted','none') : status('unknown','request')
  } else {
    const driver=hosts().iosPermissions
    if (!driver) throw new NativeIssue('unsupported','iOS 应用未安装对应的授权处理器。')
    result=iosStatus(await driver.check(iosNames[name]))
  }
  if (result.state==='granted') refused.delete(name)
  else if (refused.has(name)) return status('denied','open_settings')
  return result
}
/** @internal 无线调用只读权限，不替用户弹授权框。 */
export async function requirePermission(name:PermissionName) {
  const s=await read(name)
  if (s.state!=='granted') throw new NativeIssue('permission_denied','请先主动授权，再使用此功能。')
}
async function request(name:PermissionName) {
  if (prompting) throw new NativeIssue('unavailable','上一项授权尚未结束。')
  prompting=true
  try {
    const before=await read(name)
    if (before.state==='granted') return before
    if (before.next==='open_settings') throw new NativeIssue('permission_denied','已拒绝授权，请主动到应用设置中调整。')
    const result=Platform.OS==='android' ?
      await (async()=>{const names=androidNames(name), flags=await android.requestMultiple(names)
        return names.every(p=>flags[p]===android.RESULTS.GRANTED)})() :
      iosStatus(await hosts().iosPermissions!.request(iosNames[name])).state==='granted'
    if (!result) { refused.add(name); throw new NativeIssue('permission_denied') }
    const after=await read(name)
    if (after.state!=='granted') throw new NativeIssue('unavailable','系统尚未确认授权。')
    return after
  } finally { prompting=false }
}
async function open(name:PermissionName,{timeoutMs=90_000,signal}:{timeoutMs?:number;signal?:AbortSignal}) {
  valid(name)
  if (!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>120_000) throw new NativeIssue('execution_failed','等待时间不在支持范围。')
  if (signal?.aborted) throw new NativeIssue('cancelled')
  let away=false, finish!:()=>void
  const resumed=new Promise<void>(yes=>{finish=yes})
  // iOS 只 inactive 不证明离开过应用；只认实际 background -> active。
  const sub=AppState.addEventListener('change',next=>{
    if(next==='background') away=true
    else if(next==='active' && away) finish()
  })
  let timer:ReturnType<typeof setTimeout> | undefined, onAbort=()=>{}
  try {
    const stop=new Promise<never>((_,no)=>{
      timer=setTimeout(()=>no(new NativeIssue('unavailable','尚未确认返回应用，可稍后重新检查。')),timeoutMs)
      onAbort=()=>no(new NativeIssue('cancelled'))
      signal?.addEventListener('abort',onAbort,{once:true})
    })
    await Promise.race([Promise.all([Linking.openSettings(),resumed]),stop])
    return read(name)
  } finally { if(timer)clearTimeout(timer); signal?.removeEventListener('abort',onAbort); sub.remove() }
}
export const permission={
  getStatus:(name:PermissionName)=>nativeCall('permission.getStatus',()=>read(name)),
  request:(name:PermissionName)=>nativeCall('permission.request',()=>request(name)),
  ensure:(name:PermissionName)=>nativeCall('permission.ensure',()=>request(name)),
  openSettings:(name:PermissionName,options:{system?:boolean;timeoutMs?:number;signal?:AbortSignal}={})=>
    nativeCall('permission.openSettings',()=>open(name,options)),
}
