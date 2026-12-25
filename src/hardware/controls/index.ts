import { method, native, NativeIssue, systemInfo, wechat } from '../../platform/wechat.ts'
import { controls, notSupported, unit, type ControlDriver } from './core.ts'
export type { Battery, Strength, NativeControlHost, DeviceInfo } from './core.ts'

/** 原生驱动仅由独立 App 配置。 */
export function setNativeControlHosts(_host?:import('./core.ts').NativeControlHost) { return {ok:false as const,reason:'unsupported' as const,message:'此端没有原生设备控制驱动。'} }
export type { ScreenClip, ScreenRecordOptions, ScreenRecordingHost } from './recording.ts'
/** 非原生端不接受 Android 宿主，不假装支持全屏录制。 */
export function setScreenRecordingHost(_host?: import('./recording.ts').ScreenRecordingHost) { return }
function driver(): ControlDriver {
  const ctx = wechat()
  if(ctx.platform === 'WEAPP') {
    return {
      platform:ctx.platform, active:()=>true,
      info(){const v=systemInfo<{platform?:string;system?:string;model?:string}>(ctx,'getDeviceInfo')
        return {platform:v?.platform==='android'?'android':v?.platform==='ios'?'ios':'weapp',
          ...(typeof v?.system==='string'?{osVersion:v.system}:{}),...(typeof v?.model==='string'?{model:v.model}:{})}
      },
      async wake(){await native(ctx,'setKeepScreenOn',{keepScreenOn:true})
        return {release:async()=>{await native(ctx,'setKeepScreenOn',{keepScreenOn:false})}}
      },
      onLeave(callback) {
        const on=method<(f:()=>void)=>void>(ctx,'onAppHide'), off=method<(f:()=>void)=>void>(ctx,'offAppHide')
        on(callback); return ()=>off(callback)
      },
      async battery(){
        const v=await native<{level?:number;isCharging?:boolean}>(ctx,'getBatteryInfo')
        return {level:unit(typeof v?.level==='number'?v.level/100:undefined,'unavailable'),
          state:v?.isCharging===true?'charging':v?.isCharging===false?'discharging':'unknown'}
      },
      async impact(strength){ await native(ctx,'vibrateShort',{type:strength}) },
      async getBrightness(){ return {value:unit((await native<{value?:number}>(ctx,'getScreenBrightness'))?.value,'unavailable')} },
      async setBrightness(value){ await native(ctx,'setScreenBrightness',{value}) },
      async restoreBrightness(previous){ await native(ctx,'setScreenBrightness',{value:previous.value}) },
    }
  }
  const visible=()=>typeof document!=='undefined'&&document.visibilityState==='visible'
  return {
    platform:ctx.platform, active:ctx.platform==='H5'?visible:()=>true,
    info:()=>({platform:ctx.platform==='H5'?'web':'unknown'}),
    onLeave(fn){
      if(ctx.platform!=='H5'||typeof document==='undefined'||typeof window==='undefined')return notSupported()
      const hide=()=>{if(!visible())fn()};document.addEventListener('visibilitychange',hide);window.addEventListener('pagehide',fn)
      return ()=>{document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',fn)}
    },
    async wake(){
      if(ctx.platform!=='H5'||!globalThis.isSecureContext||typeof navigator==='undefined'||!navigator.wakeLock?.request)return notSupported()
      const sentinel=await navigator.wakeLock.request('screen')
      return {release:()=>sentinel.release(),released:()=>sentinel.released}
    },
    async battery(){
      if(ctx.platform!=='H5'||!globalThis.isSecureContext||typeof navigator==='undefined')return notSupported()
      const n=navigator as Navigator & {getBattery?:()=>Promise<{level:number;charging:boolean}>}
      if(typeof n.getBattery!=='function')return notSupported()
      const b=await n.getBattery()
      return {level:unit(b?.level,'unavailable'),state:b?.charging===true?'charging':b?.charging===false?'discharging':'unknown'}
    },
    async impact(strength){
      if(ctx.platform!=='H5'||typeof navigator==='undefined'||typeof navigator.vibrate!=='function')return notSupported()
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive)
        throw new NativeIssue('unavailable','请从按钮点击触发反馈。')
      if (!navigator.vibrate({light:12,medium:25,heavy:40}[strength])) throw new NativeIssue('unavailable')
    },
  }
}
export const {device,haptics,screen}=controls(driver)
