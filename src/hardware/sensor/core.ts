import { NativeIssue, optional, type NativeWait } from '../../platform/wechat.ts'
import { capabilityFailure, type Result } from '../../platform/capability.ts'

type Axes = { x: number; y: number; z: number }
export type SensorData = {
  acceleration: Axes & { unit: 'g' | 'm/s²' | 'platform' }
  gyroscope: Axes & { unit: 'rad/s' | 'platform' }
  compass: { degrees: number; reference: 'magnetic' | 'platform' }
  light: { lux: number }
  pressure: { hPa: number }
  proximity: { near: boolean }
  steps: { steps: number; period: 'session' }
}
export type SensorKind = keyof SensorData
export type SensorSubscription = { unsubscribe(): Promise<Result<void>> }
export type Start = (kind: SensorKind, emit: (sample: SensorData[SensorKind])=>void,
  fail:(error: unknown)=>void, signal:AbortSignal)=>Promise<()=>void|Promise<void>>
type Sink = { emit:(sample:SensorData[SensorKind])=>void; fail:(error:unknown)=>void }
type Stream = { sinks:Set<Sink>; controller:AbortController; lifetime: Promise<void>; stop?:()=>Promise<void> }
export const noSensor = () => new NativeIssue('unsupported','当前平台或设备没有此传感器。')
export function finite(x:unknown):number {
  if(typeof x!=='number'||!Number.isFinite(x))throw new NativeIssue('execution_failed','传感器没有返回有效测量值。')
  return x
}
export function axes(value:{x?:unknown;y?:unknown;z?:unknown}) {return {x:finite(value.x),y:finite(value.y),z:finite(value.z)}}
export function measure(value:unknown, kind:'light'|'pressure') {
  const n=finite(value)
  if(n<0 || (kind==='pressure'&&n===0))throw new NativeIssue('execution_failed','设备测量值超出有效范围。')
  return n
}
export function heading(degrees:unknown, reference:'magnetic'|'platform') {
  const n=finite(degrees)
  if(n<0||n>360)throw new NativeIssue('unavailable','当前没有有效方位。')
  return {degrees:n===360?0:n,reference}
}
/** 多个调用者共享同一传感器，解除一个订阅不关闭其他调用者；最后一个离开才停止原生源。 */
export function createSensor(platform:()=>string, start:Start) {
  const streams=new Map<SensorKind,Stream>(), closing=new Map<SensorKind,Promise<void>>()
  function channel(kind:SensorKind):Stream {
    const existing=streams.get(kind)
    if(existing)return existing
    const controller=new AbortController(), sinks=new Set<Sink>()
    const stream:Stream={sinks,controller,lifetime:Promise.resolve()}
    streams.set(kind,stream)
    const fault=(cause:unknown)=>{for(const sink of [...sinks])sink.fail(cause)}
    // 延迟一个微任务，确保第一个消费者已登记；等待上一个源释放，避免迟到的 stop 影响下一次。
    stream.lifetime=(async()=>{
      await (closing.get(kind)??Promise.resolve())
      if(controller.signal.aborted)return
      const release=await start(kind, value=>{
        if(!controller.signal.aborted)for(const sink of [...sinks])sink.emit(value)
      },fault,controller.signal)
      stream.stop=async()=>{await release()}
    })().catch(fault)
    return stream
  }
  function idle(kind:SensorKind,stream:Stream):Promise<void>{
    if(stream.sinks.size || streams.get(kind)!==stream)return Promise.resolve()
    streams.delete(kind)
    stream.controller.abort()
    const pending=stream.lifetime.then(()=>stream.stop?.())
    closing.set(kind,pending)
    // 清理失败时不伪报成功。下一代会继续看到该故障，而不是创建第二个活动硬件源。
    void pending.then(()=>{if(closing.get(kind)===pending)closing.delete(kind)},()=>{})
    return pending
  }
  function use<K extends SensorKind,R>(kind:K, receive:((x:SensorData[K])=>void)|undefined,
    options:NativeWait, once:boolean):Promise<Result<R>>{
    const host={platform:platform()}, name='sensor.'+kind
    return optional(name,host,async()=>{
      if(!['acceleration','gyroscope','compass','light','pressure','proximity','steps'].includes(kind) || !once&&typeof receive!=='function')
        throw new NativeIssue('execution_failed','请提供传感器名称和数据回调。')
      const {signal,timeoutMs=5000}=options
      if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000)throw new NativeIssue('execution_failed','等待首个读数的时限应为 1 至 120000 毫秒。')
      if(signal?.aborted)throw new NativeIssue('cancelled')
      const stream=channel(kind)
      let done=false,seen=false,release:Promise<void>|undefined
      let resolve!:(r:R)=>void,reject!:(e:unknown)=>void
      const first=new Promise<R>((yes,no)=>{resolve=yes;reject=no})
      const report=()=>{capabilityFailure(name+'.callback',host.platform,'unavailable','订阅已结束或回调未完成。')}
      const onAbort=()=>sink.fail(new NativeIssue('cancelled'))
      const timer=setTimeout(()=>sink.fail(new NativeIssue('unavailable','没有在规定时间收到传感器读数。')),timeoutMs)
      const close=()=>{
        if(release)return release
        done=true;clearTimeout(timer);signal?.removeEventListener('abort',onAbort);stream.sinks.delete(sink)
        return release=idle(kind,stream)
      }
      const sub:SensorSubscription={unsubscribe:()=>optional(name+'.unsubscribe',host,close)}
      const sink:Sink={
        emit:sample=>{
          if(done)return
          const typed=sample as SensorData[K]
          if(!seen){
            seen=true;clearTimeout(timer)
            if(once){
              // 先释放监听，再交付原始读数；其他调用者仍持有时无需停止底层。
              void close().then(()=>resolve({...typed} as R),reject);return
            }
            resolve(sub as R)
          }
          try{void Promise.resolve(receive?.({...typed})).catch(report)}catch{report()}
        },
        fail:err=>{
          if(done)return
          const wasSeen=seen
          void close().catch(report)
          if(!wasSeen)reject(err);else report()
        },
      }
      stream.sinks.add(sink);signal?.addEventListener('abort',onAbort,{once:true})
      if(signal?.aborted)onAbort()
      return first
    })
  }
  const one=<K extends SensorKind>(kind:K,o:NativeWait={})=>use<K,SensorData[K]>(kind,undefined,o,true)
  return {
    getAcceleration:(options:NativeWait={})=>one('acceleration',options),
    getGyroscope:(options:NativeWait={})=>one('gyroscope',options),
    getCompass:(options:NativeWait={})=>one('compass',options),
    getLight:(options:NativeWait={})=>one('light',options),
    getPressure:(options:NativeWait={})=>one('pressure',options),
    getProximity:(options:NativeWait={})=>one('proximity',options),
    getSteps:(options:NativeWait={})=>one('steps',options),
    subscribe:<K extends SensorKind>(kind:K,receive:(sample:SensorData[K])=>void,options:NativeWait={})=>
      use<K,SensorSubscription>(kind,receive,options,false),
  }
}

type Subscription = { remove(): void }
type Permission = { granted?: boolean; status?: string }
type MotionGate = {
  isAvailableAsync(): Promise<boolean>
  getPermissionsAsync?(): Promise<Permission>
  requestPermissionsAsync?(): Promise<Permission>
}
interface Readings<T> extends MotionGate { addListener(fn:(value:T)=>void):Subscription }
/** 可直接传入 expo-sensors 的命名导出；指南针另可传入 expo-location。绑定本身不读传感器或请求权限。 */
export interface ProximityHost {
  addListener(name:'onSindreProximity',fn:(value:{near:boolean})=>void):Subscription
  startProximity():Promise<boolean>
  stopProximity():Promise<void>
}
export interface ExpoSensorHost {
  Proximity?:ProximityHost
  Accelerometer?: Readings<Axes>
  Gyroscope?: Readings<Axes>
  Barometer?: Readings<{pressure:number}>
  LightSensor?: Readings<{illuminance:number}>
  Pedometer?: MotionGate & { watchStepCount(fn:(value:{steps:number})=>void):Subscription }
  Location?: {
    getForegroundPermissionsAsync():Promise<Permission>
    requestForegroundPermissionsAsync():Promise<Permission>
    watchHeadingAsync(fn:(value:{magHeading:number;accuracy:number})=>void,onError?:(reason:string)=>void):Promise<Subscription>
  }
}
