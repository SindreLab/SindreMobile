import { AppState, Platform } from '../wireless/runtime.native.ts'
import { NativeIssue } from '../../platform/wechat.ts'
import { controls, notSupported, unit, type NativeControlHost, type ControlDriver } from './core.ts'
export type { Battery, Strength, DeviceInfo } from './core.ts'

export type { NativeControlHost } from './core.ts'
export type { ScreenClip, ScreenRecordOptions, ScreenRecordingHost } from './recording.ts'
let recording: import('./recording.ts').ScreenRecordingHost | undefined
/** 原生启动入口可选绑定；不申请授权，也不读屏。默认 CLI 在选装后自动绑定。 */
export function setScreenRecordingHost(host?: import('./recording.ts').ScreenRecordingHost) { recording = host }
let hosts: NativeControlHost = {}
/** 仅应用原生入口配置一次：setNativeControlHosts({battery: Battery, haptics: Haptics, brightness: Brightness})。 */
export function setNativeControlHosts(value:NativeControlHost={}){hosts={...value};return {ok:true as const,value:undefined}}
const wakeTag='sindremobile:controls:'+Math.random().toString(36).slice(2)
function driver():ControlDriver {
  const h=hosts
  return {
    platform:Platform.OS, recording: Platform.OS === 'android' ? recording : undefined, active:()=>AppState.currentState==='active',
    info(){return {platform:Platform.OS==='android'?'android':Platform.OS==='ios'?'ios':'unknown',
      ...(h.device?.osVersion?{osVersion:h.device.osVersion}:Platform.Version!=null?{osVersion:String(Platform.Version)}:{}),
      ...(h.device?.modelName?{model:h.device.modelName}:{})}},
    async wake(){
      const k=h.keepAwake
      if(!k?.activateKeepAwakeAsync||!k.deactivateKeepAwake||!await k.isAvailableAsync())return notSupported()
      await k.activateKeepAwakeAsync(wakeTag)
      return {release:()=>k.deactivateKeepAwake(wakeTag)}
    },
    onLeave(f){ const s=AppState.addEventListener('change',state=>{if(state==='background')f()}); return ()=>s.remove() },
    async battery(){
      if(!h.battery?.getPowerStateAsync)return notSupported()
      const v=await h.battery.getPowerStateAsync()
      return {level:unit(v?.batteryLevel,'unavailable'),
        state:v?.batteryState===1?'discharging':v?.batteryState===2?'charging':v?.batteryState===3?'full':'unknown'}
    },
    async impact(style){
      if(!h.haptics?.impactAsync)return notSupported()
      await h.haptics.impactAsync(style)
    },
    async getBrightness(){
      const b=h.brightness; if(!b?.getBrightnessAsync || !b.setBrightnessAsync)return notSupported()
      if(Platform.OS==='android' && (!b.isUsingSystemBrightnessAsync || !b.restoreSystemBrightnessAsync))return notSupported('Android 亮度驱动缺少恢复系统亮度的接口。')
      const followsSystem=Platform.OS==='android'?await b.isUsingSystemBrightnessAsync!():false
      return {value:unit(await b.getBrightnessAsync(),'unavailable'),followsSystem}
    },
    async setBrightness(value){
      if(!h.brightness?.setBrightnessAsync)return notSupported()
      await h.brightness.setBrightnessAsync(value)
    },
    async restoreBrightness(previous){
      const b=h.brightness; if(!b)return notSupported()
      if(previous.followsSystem && Platform.OS==='android'){
        if(!b.restoreSystemBrightnessAsync)throw new NativeIssue('unsupported')
        await b.restoreSystemBrightnessAsync()
      }else await b.setBrightnessAsync(previous.value)
    },
  }
}
export const {device,haptics,screen}=controls(driver)
