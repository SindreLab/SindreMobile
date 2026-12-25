import { captureControls, type ScreenRecordingHost } from './recording.ts'
import { NativeIssue, optional } from '../../platform/wechat.ts'

/** level 是 0..1；不能确定是否充电时用 unknown，不把未知当作未充电。 */
export type Battery = { level: number; state: 'charging' | 'discharging' | 'full' | 'unknown' }
export type Strength = 'light' | 'medium' | 'heavy'
export type Brightness = { value: number; followsSystem?: boolean }
export type DeviceInfo = { platform: 'android'|'ios'|'web'|'weapp'|'unknown'; osVersion?:string; model?:string }
export type WakeHold = { release():Promise<void>; released?():boolean }
export type ControlDriver = {
  recording?: ScreenRecordingHost
  info?():DeviceInfo
  wake?():Promise<WakeHold>
  platform: string
  active(): boolean
  onLeave(release: () => void): () => void
  battery?(): Promise<Battery>
  impact?(strength: Strength): Promise<void>
  getBrightness?(): Promise<Brightness>
  setBrightness?(value: number): Promise<void>
  restoreBrightness?(previous: Brightness): Promise<void>
}
export function unit(value: unknown, reason: 'execution_failed' | 'unavailable' = 'execution_failed'): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1)
    throw new NativeIssue(reason, reason === 'unavailable' ? '系统没有返回有效读数。' : '亮度应为 0 到 1 的有限数。')
  return value
}
export function notSupported(message?: string): never { throw new NativeIssue('unsupported', message) }
function foreground(d: ControlDriver) {
  if (!d.active()) throw new NativeIssue('unavailable', '请在前台操作。')
}
/** 共享一套亮度所有权：恢复 SDK 改动的亮度，不覆盖用户随后在系统中手动做的调整。 */
export function controls(driver: () => ControlDriver) {
  let enabled = true
  let lease: { d: ControlDriver; previous: Brightness; last: number; unlisten: () => void } | undefined
  let queue: Promise<unknown> = Promise.resolve()
  let wakeQueue:Promise<unknown>=Promise.resolve()
  const wakeSerial=<T>(task:()=>Promise<T>)=>{const next=wakeQueue.then(task,task);wakeQueue=next.catch(()=>undefined);return next}
  let wake:{generation:symbol;hold:WakeHold;d:ControlDriver;owners:Set<symbol>;off:()=>void}|undefined
  const releaseWake=async (key?:symbol)=>{
    const current=wake
    if(!current||key!==undefined&&!current.owners.has(key))return false
    if(key!==undefined && current.owners.size>1){current.owners.delete(key);return true}
    if(!current.hold.released?.())await current.hold.release()
    current.owners.clear();current.off();wake=undefined;return true
  }
  const serial = <T>(task: () => Promise<T>) => {
    const next = queue.then(task, task); queue = next.catch(() => undefined); return next
  }
  const restore = async () => {
    const state = lease
    if (!state) return false
    const actual = await state.d.getBrightness!()
    // 系统亮度通常量化为 0..255，最多允许一个刻度；系统已恢复时不再干预。
    if (!actual.followsSystem && Math.abs(unit(actual.value, 'unavailable') - state.last) <= 1/255 + 1e-5)
      await state.d.restoreBrightness!(state.previous)
    state.unlisten(); lease = undefined; return true
  }
  const haptic = (strength: Strength) => {
    const d = driver()
    return optional('haptics.'+strength,d,async()=> {
      if (!enabled) return 'disabled' as const
      foreground(d); if (!d.impact) return notSupported()
      await d.impact(strength); return 'requested' as const
    })
  }
  return {
    device: {
      /** 示例：await device.getInfo()。仅公开平台、可选系统版本与机型，绝不读系统唯一标识。 */
      getInfo(){const d=driver();return optional('device.getInfo',d,async()=>{if(!d.info)return notSupported();return d.info()})},
      /** 示例：const r = await device.getBattery()。按需读取，不订阅设备状态。 */
      getBattery() {
        const d = driver()
        return optional('device.getBattery',d,async()=>{
          foreground(d); if (!d.battery) return notSupported()
          const v = await d.battery()
          const states: Battery['state'][] = ['charging','discharging','full','unknown']
          if (!v || !states.includes(v.state)) throw new NativeIssue('unavailable')
          return { level: unit(v.level,'unavailable'), state:v.state }
        })
      },
    },
    haptics: {
      /** 示例：haptics.setEnabled(false)。应用内关闭后不向系统发送任何振动请求。 */
      setEnabled(value: boolean) { enabled = value === true },
      light:()=>haptic('light'), medium:()=>haptic('medium'), heavy:()=>haptic('heavy'),
    },
    screen: {
      ...captureControls(driver),
      /** 例如预览过程中调用 await screen.keepAwake()，离开页面调用返回的 release()。多个持有人互不打断。 */
      keepAwake(){
        const d=driver(), key=Symbol()
        return optional('screen.keepAwake',d,()=>wakeSerial(async()=>{
          foreground(d);if(!d.wake)return notSupported()
          if(wake?.hold.released?.()){wake.off();wake=undefined}
          if(!wake){
            let left=false
            const generation=Symbol()
            const off=d.onLeave(()=>{left=true;void optional('screen.releaseAwake',d,()=>wakeSerial(async()=>wake?.generation===generation ? releaseWake():false))})
            try{
              const hold=await d.wake();wake={generation,hold,d,owners:new Set(),off}
              if(left||!d.active()){await releaseWake();throw new NativeIssue('cancelled')}
            }catch(e){if(!wake)off();throw e}
          }
          wake.owners.add(key)
          return {release:()=>optional('screen.releaseAwake',d,()=>wakeSerial(()=>releaseWake(key)))}
        }))
      },
      /** 示例：await screen.setBrightness(0.6)。先记住原值；页面结束可显式 restore，退后台会尝试恢复。 */
      setBrightness(value: number) {
        const host = driver()
        return optional('screen.setBrightness',host,()=>serial(async()=>{
          unit(value); const d = lease?.d ?? host; foreground(d)
          if (!d.getBrightness || !d.setBrightness || !d.restoreBrightness) return notSupported()
          const previous = await d.getBrightness(); unit(previous.value,'unavailable')
          foreground(d)
          const previousLease = lease
          const first = !previousLease
          let left = false
          const onLeave = ()=>{left=true; void optional('screen.restore',d,()=>serial(restore)) }
          const unlisten = first ? d.onLeave(onLeave) : ()=>{}
          try {
            foreground(d); await d.setBrightness(value)
            if (!lease) lease = {d, previous, last:value, unlisten}
            else {
              if (previous.followsSystem || Math.abs(previous.value-lease.last)>1/255+1e-5) lease.previous = previous
              lease.last = value
            }
            if (left || !d.active()) { await restore(); throw new NativeIssue('cancelled','应用已离开前台。') }
          } catch(e) { if (first && !lease && !left) unlisten(); throw e }
        }))
      },
      /** 只恢复本次 SDK 持有的亮度；没有接管时返回 false。 */
      restore() { const d=lease?.d ?? driver(); return optional('screen.restore',d,()=>serial(restore)) },
    },
  }
}
/** 对应 Expo 官方模块；按需绑定，不请求修改 Android 系统亮度的权限。 */
export type NativeControlHost = {
  keepAwake?: {isAvailableAsync():Promise<boolean>;activateKeepAwakeAsync(tag:string):Promise<void>;deactivateKeepAwake(tag:string):Promise<void>}
  device?: {modelName?:string|null;osVersion?:string|null}
  battery?: {getPowerStateAsync():Promise<{batteryLevel:number;batteryState:number}>}
  haptics?: {impactAsync(style: Strength):Promise<void>}
  brightness?: {
    getBrightnessAsync():Promise<number>; setBrightnessAsync(value:number):Promise<void>
    isUsingSystemBrightnessAsync?():Promise<boolean>; restoreSystemBrightnessAsync?():Promise<void>
  }
}
