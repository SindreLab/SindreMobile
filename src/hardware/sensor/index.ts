import { NativeIssue, method, native, wechat, type WechatContext } from '../../platform/wechat.ts'
import { axes, createSensor, measure, heading, noSensor, type SensorData, type SensorKind, type Start } from './core.ts'
import { capabilityFailure } from '../../platform/capability.ts'
import type { ExpoSensorHost } from './core.ts'
export type { ExpoSensorHost,ProximityHost,SensorData,SensorKind,SensorSubscription } from './core.ts'
/** H5/微信使用各自平台 API；不在网页模拟 Expo 原生模块。 */
export function setExpoSensorHost(_host?:ExpoSensorHost){return capabilityFailure<void>('sensor.bind',wechat().platform,'unsupported','只有原生应用需要绑定 expo-sensors。')}
type Sample=SensorData[SensorKind]
type WxEvent={x?:unknown;y?:unknown;z?:unknown;direction?:unknown}
type Hook=(fn:(event:WxEvent)=>void)=>void
const wxNames={acceleration:'Accelerometer',gyroscope:'Gyroscope',compass:'Compass'} as const
async function wxSource(host:WechatContext,kind:SensorKind,emit:(x:Sample)=>void,fail:(e:unknown)=>void,signal:AbortSignal) {
  if(kind!=='acceleration'&&kind!=='gyroscope'&&kind!=='compass')throw noSensor()
  const suffix=wxNames[kind]
  const on=method<Hook>(host,'on'+suffix+'Change'),off=method<Hook>(host,'off'+suffix+'Change')
  const hide=method<(f:()=>void)=>void>(host,'onAppHide'),unhide=method<(f:()=>void)=>void>(host,'offAppHide')
  method(host,'start'+suffix);method(host,'stop'+suffix)
  const stopped=()=>fail(new NativeIssue('cancelled','应用已进入后台，传感器已停止。'))
  const listener=(e:WxEvent)=>{
    if(signal.aborted)return
    try { emit(kind==='compass'?heading(e.direction,'platform'):{...axes(e),unit:'platform'}) } catch(err){fail(err)}
  }
  // 仅在 start 回报成功后才拥有系统采样；超时的调用也不能停止另一个消费者的读数。
  let subscribed=false, hidden=false, owned=false
  const detach=()=>{
    try{if(subscribed){subscribed=false;off(listener)}}finally{if(hidden){hidden=false;unhide(stopped)}}
  }
  const onAbort=()=>{try{detach()}catch{/* 正式释放仍会回收底层采样。 */}}
  const release=async()=>{
    signal.removeEventListener('abort',onAbort)
    try{detach()}finally{
      if(owned){owned=false;await native(host,'stop'+suffix,{},{timeoutMs:3000})}
    }
  }
  try {
    if(signal.aborted)throw new NativeIssue('cancelled')
    hide(stopped);hidden=true
    on(listener);subscribed=true
    signal.addEventListener('abort',onAbort,{once:true})
    // 原生 start 回执前不允许同种传感器再次开始。调用者的首样本超时单独结算；
    // 迟到的成功只回收这一代采样，不会误停后续新订阅。
    const begin=method<(options:{interval?:string;success:()=>void;fail:(e:unknown)=>void})=>void>(host,'start'+suffix)
    await new Promise<void>((resolve,reject)=>begin({...(kind==='compass'?{}:{interval:'normal'}),success:resolve,fail:reject}))
    owned=true
    return release
  } catch(e){await release();throw e}
}
type WebReading=EventTarget & {start():void;stop():void;x?:number;y?:number;z?:number;illuminance?:number;near?:boolean}
type SensorConstructor=new(options:{frequency:number})=>WebReading
function webSource(kind:SensorKind,emit:(x:Sample)=>void, fail:(error:unknown)=>void,signal:AbortSignal) {
  if(typeof document==='undefined'||globalThis.isSecureContext!==true)throw noSensor()
  if(document.visibilityState==='hidden')throw new NativeIssue('unavailable','请在前台读取传感器。')
  const web=globalThis as unknown as { Accelerometer?:SensorConstructor;Gyroscope?:SensorConstructor;AmbientLightSensor?:SensorConstructor;ProximitySensor?:SensorConstructor }
  const ctor=kind==='acceleration'?web.Accelerometer:kind==='gyroscope'?web.Gyroscope:kind==='light'?web.AmbientLightSensor:kind==='proximity'?web.ProximitySensor:undefined
  if(!ctor)throw noSensor()
  const driver=new ctor({frequency:10})
  const onHidden=()=>{if(document.visibilityState==='hidden')fail(new NativeIssue('cancelled'))}
  const error=(event:Event)=>{const e=(event as Event&{error?:DOMException}).error;fail(e?.name==='NotReadableError'?new NativeIssue('unavailable'):e??new NativeIssue('execution_failed'))}
  const read=()=>{
    if(signal.aborted)return
    try{
      if(kind==='acceleration')emit({...axes(driver),unit:'m/s²'})
      else if(kind==='gyroscope')emit({...axes(driver),unit:'rad/s'})
      else if(kind==='light')emit({lux:measure(driver.illuminance,'light')})
      else if(typeof driver.near==='boolean')emit({near:driver.near})
      else throw new NativeIssue('unavailable','传感器没有提供有效的远近读数。')
    }catch(e){fail(e)}
  }
  const release=()=>{driver.removeEventListener('reading',read);driver.removeEventListener('error',error);document.removeEventListener('visibilitychange',onHidden);driver.stop()}
  driver.addEventListener('reading',read);driver.addEventListener('error',error);document.addEventListener('visibilitychange',onHidden)
  try{driver.start();return release}catch(e){release();throw e}
}
const source:Start=async(kind,emit,fail,signal)=>{
  const host=wechat()
  if(host.platform==='WEAPP')return wxSource(host,kind,emit,fail,signal)
  if(host.platform==='H5')return webSource(kind,emit,fail,signal)
  throw noSensor()
}
export const sensor=createSensor(()=>wechat().platform,source)
