import { AppState, Platform } from '../wireless/runtime.native.ts'
import { NativeIssue } from '../../platform/wechat.ts'
import type { Result } from '../../platform/capability.ts'
import { axes, createSensor, finite, measure, heading, noSensor, type ExpoSensorHost, type SensorData, type SensorKind, type Start } from './core.ts'
export type { ExpoSensorHost,ProximityHost,SensorData,SensorKind,SensorSubscription } from './core.ts'

let host: ExpoSensorHost | undefined
let activeSources = 0
/** 示例：setExpoSensorHost({ Accelerometer, Gyroscope, LightSensor, Barometer, Pedometer, Location })。可只绑定所需模块。 */
export function setExpoSensorHost(value?: ExpoSensorHost):Result<void>{
  if(activeSources)return {ok:false,reason:'unavailable',message:'请先停止现有传感器订阅。'}
  host=value?{...value}:undefined
  return {ok:true,value:undefined}
}
const source:Start=async(kind,emit,fail,signal)=>{
  if(!host || !['ios','android'].includes(Platform.OS))throw noSensor()
  if(AppState.currentState!=='active')throw new NativeIssue('unavailable','请在前台读取传感器。')
  const api=host
  let closed=false, eligible=true, subscription:{remove():void|Promise<void>}|undefined
  const check=()=>{if(signal.aborted||!eligible)throw new NativeIssue('cancelled')}
  const guard=<T>(map:(value:T)=>SensorData[SensorKind])=>(value:T)=>{
    if(!closed&&!signal.aborted)try{emit(map(value))}catch(e){fail(e)}
  }
  const sub=AppState.addEventListener('change',state=>{
    if(state==='background'){eligible=false;fail(new NativeIssue('cancelled','应用已进入后台，采样已停止。'))}
  })
  activeSources++
  const release=async()=>{
    if(closed)return
    closed=true
    try{await subscription?.remove()}finally{try{sub.remove()}finally{activeSources--}}
  }
  const gate=async(
    get:(()=>Promise<{status?:string;granted?:boolean}>)|undefined,
    request:(()=>Promise<{status?:string;granted?:boolean}>)|undefined,
    required:boolean,
  )=>{
    check()
    if(!get){if(required)throw noSensor();return}
    let permission=await get();check()
    if(permission.status==='undetermined'&&request){permission=await request();check()}
    if(permission.granted!==true && permission.status!=='granted')throw new NativeIssue('permission_denied','传感器权限未获允许。')
  }
  try{
    if(kind==='proximity'){
      const bridge=api.Proximity
      if(!bridge?.startProximity||!bridge.stopProximity||!bridge.addListener)throw noSensor()
      let owned=false
      const listener=bridge.addListener('onSindreProximity',guard((v:{near:boolean})=>{
        if(typeof v.near!=='boolean')throw new NativeIssue('unavailable','设备没有报告远近。')
        return {near:v.near}
      }))
      subscription={async remove(){try{listener.remove()}finally{if(owned)await bridge.stopProximity()}}}
      owned=await bridge.startProximity()
      if(!owned)throw noSensor()
    }else if(kind==='compass'){
      const loc=api.Location
      if(!loc?.watchHeadingAsync)throw noSensor()
      await gate(()=>loc.getForegroundPermissionsAsync(),()=>loc.requestForegroundPermissionsAsync(),true)
      check()
      subscription=await loc.watchHeadingAsync(v=>{
        if(!closed&&!signal.aborted&&Number.isFinite(v.accuracy)&&v.accuracy>0)
          guard((x:typeof v)=>heading(x.magHeading,'magnetic'))(v)
      },()=>{if(!closed)fail(new NativeIssue('unavailable','设备未返回指南针方向。'))})
    }else{
      const device=kind==='acceleration'?api.Accelerometer:kind==='gyroscope'?api.Gyroscope:
        kind==='light'&&Platform.OS==='android'?api.LightSensor:kind==='pressure'?api.Barometer:kind==='steps'?api.Pedometer:undefined
      if(!device||typeof device.isAvailableAsync!=='function'||!await device.isAvailableAsync())throw noSensor()
      await gate(device.getPermissionsAsync?.bind(device),device.requestPermissionsAsync?.bind(device),kind==='steps')
      check()
      if(kind==='acceleration')subscription=api.Accelerometer!.addListener(guard((p:{x:number;y:number;z:number})=>({...axes(p),unit:'g' as const})))
      else if(kind==='gyroscope')subscription=api.Gyroscope!.addListener(guard((p:{x:number;y:number;z:number})=>({...axes(p),unit:'rad/s' as const})))
      else if(kind==='light')subscription=api.LightSensor!.addListener(guard((p:{illuminance:number})=>({lux:measure(p.illuminance,'light')})))
      else if(kind==='pressure')subscription=api.Barometer!.addListener(guard((p:{pressure:number})=>({hPa:measure(p.pressure,'pressure')})))
      else if(kind==='steps')subscription=api.Pedometer!.watchStepCount(guard((p:{steps:number})=>{
        const steps=finite(p.steps)
        if(!Number.isSafeInteger(steps)||steps<0)throw new NativeIssue('execution_failed','设备计步读数无效。')
        return {steps,period:'session' as const}
      }))
      else throw noSensor()
    }
    check()
    return release
  }catch(error){await release();throw error}
}
export const sensor=createSensor(()=>Platform.OS,source)
