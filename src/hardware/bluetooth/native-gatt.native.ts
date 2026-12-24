import { checkedText, NativeIssue, type NativeWait } from '../../platform/wechat.ts'
import { capabilityFailure } from '../../platform/capability.ts'
import { nativeCall, Platform } from '../wireless/runtime.native.ts'
import type { NativeBleManager, NativeGattCharacteristic } from '../wireless/index.ts'
import type { BleCharacteristic, BleService, GattRead, GattService, GattSubscription, GattWrite } from './gatt.ts'

type Connection = object
type Access = {
  manager(): NativeBleManager | undefined
  connection(id: string): Connection | undefined
  uuid(id: string): string
}
type Session = { ready: boolean; busy: boolean; close: Set<() => void>; listening: Set<string> }
const unavailable = () => new NativeIssue('unavailable', '请先通过本应用连接选定的 BLE 设备。')
const unsupported = () => new NativeIssue('unsupported', '当前原生宿主没有安装所需的 BLE GATT 能力。')
const damaged = () => new NativeIssue('execution_failed', '原生蓝牙响应没有匹配指定设备或特征。')

/** 调用方只看 ArrayBuffer；原生库使用 Base64，不能将字节视为 UTF-8 文本。 */
function fromNative(value: string | null) {
  if (typeof value !== 'string' || value.length > 4096 || value.length % 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw damaged()
  if (typeof globalThis.atob !== 'function') throw unsupported()
  const binary = globalThis.atob(value)
  return Uint8Array.from(binary, letter => letter.charCodeAt(0)).buffer
}
function toNative(value: GattWrite['value']) {
  if (!(value instanceof ArrayBuffer) && !ArrayBuffer.isView(value))
    throw new NativeIssue('execution_failed', '写入数据必须是 ArrayBuffer 或其视图。')
  if (typeof globalThis.btoa !== 'function') throw unsupported()
  const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer,value.byteOffset,value.byteLength)
  // ATT 一个特征值最多 512 字节；此入口不擅自拆分，也不重发业务命令。
  if (bytes.byteLength > 512) throw new NativeIssue('execution_failed','一次写入超过 512 字节；请按设备协议拆分。')
  return { base64: globalThis.btoa(String.fromCharCode(...bytes)), size: bytes.byteLength }
}
function validateWait({ timeoutMs = 5_000, signal }: NativeWait) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000)
    throw new NativeIssue('execution_failed','蓝牙操作的超时应为 1 至 30000 毫秒。')
  if (signal?.aborted) throw new NativeIssue('cancelled')
  return timeoutMs
}

/** 为本 SDK 持有的连接启用原生 GATT；断线立即失效，不接管别的应用/组件的连接。 */
export function createNativeGatt(access: Access) {
  const sessions = new WeakMap<Connection,Session>()
  let next = 0
  const newId = () => 'sindremobile-gatt-' + ++next
  function dropped(connection: Connection) {
    const session = sessions.get(connection)
    if (session) {
      sessions.delete(connection)
      for (const close of [...session.close]) close()
    }
  }
  function binding(deviceId: string) {
    checkedText(deviceId, '请选择已连接的蓝牙设备。')
    const manager = access.manager()
    if (!manager?.discoverAllServicesAndCharacteristicsForDevice) throw unsupported()
    const token = access.connection(deviceId)
    if (!token) throw unavailable()
    const session = sessions.get(token) ?? { ready:false, busy:false, close:new Set<()=>void>(), listening:new Set<string>() }
    sessions.set(token,session)
    return { manager,token,session }
  }
  /** 超时/取消只终止本次等待；底层 Promise 在确认结束前占用此连接的串行槽。 */
  async function run<T>(deviceId:string, options:NativeWait,
    action:(manager:NativeBleManager,session:Session,id:string,guard:()=>void)=>Promise<T>) {
    const timeoutMs = validateWait(options)
    const {manager,token,session} = binding(deviceId)
    if (session.busy) throw new NativeIssue('unavailable','此连接上一次蓝牙操作尚未结束。')
    session.busy = true
    const id=newId()
    let stopped:NativeIssue|undefined, reject!:(e:NativeIssue)=>void
    const interrupt=new Promise<never>((_,no)=>{reject=no})
    const stop=(cause:NativeIssue)=>{
      if(stopped)return
      stopped=cause;reject(cause)
      try { void Promise.resolve(manager.cancelTransaction?.(id)).catch(()=>{}) } catch {}
    }
    const onAbort=()=>stop(new NativeIssue('cancelled')), onDisconnect=()=>stop(unavailable())
    const timer=setTimeout(()=>stop(new NativeIssue('unavailable','等待原生蓝牙响应超时。')),timeoutMs)
    const guard=()=>{
      if(stopped)throw stopped
      if(options.signal?.aborted)throw new NativeIssue('cancelled')
      if(access.connection(deviceId)!==token)throw unavailable()
    }
    session.close.add(onDisconnect)
    options.signal?.addEventListener('abort',onAbort,{once:true})
    const request=Promise.resolve().then(async()=>{
      guard()
      if(!session.ready){
        const peer=await manager.discoverAllServicesAndCharacteristicsForDevice!(deviceId,id)
        guard()
        if(peer?.id!==deviceId)throw damaged()
        session.ready=true
      }
      const reply=await action(manager,session,id,guard)
      guard()
      return reply
    }).finally(()=>{session.busy=false})
    try { return await Promise.race([request,interrupt]) }
    finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort',onAbort)
      session.close.delete(onDisconnect)
    }
  }
  function ensureReply(value:NativeGattCharacteristic|undefined|null,peer:string,service:string,characteristic?:string) {
    if(!value || value.deviceID!==peer || access.uuid(value.serviceUUID)!==service ||
      (characteristic!==undefined && access.uuid(value.uuid)!==characteristic)) throw damaged()
    return value
  }
  return {
    dropped,
    api: {
      getServices(deviceId:string) {
        return nativeCall<BleService[]>('bluetooth.getServices',()=>run(deviceId,{},async manager=>{
          if(!manager.servicesForDevice) throw unsupported()
          const list=await manager.servicesForDevice(deviceId)
          if(!Array.isArray(list))throw damaged()
          return list.map(service=>{
            if(service.deviceID!==deviceId || typeof service.isPrimary!=='boolean')throw damaged()
            return {id:access.uuid(service.uuid),primary:service.isPrimary}
          })
        }))
      },
      getCharacteristics(target:GattService) {
        return nativeCall<BleCharacteristic[]>('bluetooth.getCharacteristics',()=>{
          const {deviceId}=target, service=access.uuid(target.serviceId)
          return run(deviceId,{},async manager=>{
            if(!manager.characteristicsForDevice)throw unsupported()
            const list=await manager.characteristicsForDevice(deviceId,service)
            if(!Array.isArray(list))throw damaged()
            return list.map(characteristic=>{
              const v=ensureReply(characteristic,deviceId,service)
              return {id:access.uuid(v.uuid),read:v.isReadable===true,
                write:v.isWritableWithResponse===true||v.isWritableWithoutResponse===true,
                writeDefault:v.isWritableWithResponse===true,writeNoResponse:v.isWritableWithoutResponse===true,
                notify:v.isNotifiable===true,indicate:v.isIndicatable===true}
            })
          })
        })
      },
      read(options:GattRead) {
        return nativeCall<ArrayBuffer>('bluetooth.read',()=>{
          const {deviceId}=options,service=access.uuid(options.serviceId),characteristic=access.uuid(options.characteristicId)
          return run(deviceId,options,async(manager,_session,id)=>{
            if(!manager.readCharacteristicForDevice)throw unsupported()
            const v=await manager.readCharacteristicForDevice(deviceId,service,characteristic,id)
            return fromNative(ensureReply(v,deviceId,service,characteristic).value)
          })
        })
      },
      write(options:GattWrite) {
        return nativeCall<{acceptedBytes:number}>('bluetooth.write',()=>{
          const {deviceId,writeType='write'}=options,service=access.uuid(options.serviceId),characteristic=access.uuid(options.characteristicId)
          if(writeType!=='write'&&writeType!=='writeNoResponse')throw new NativeIssue('execution_failed','不支持的蓝牙写入类型。')
          const {base64,size}=toNative(options.value)
          return run(deviceId,options,async(manager,_session,id)=>{
            const write=writeType==='write'?manager.writeCharacteristicWithResponseForDevice:manager.writeCharacteristicWithoutResponseForDevice
            if(!write)throw unsupported()
            const v=await write.call(manager,deviceId,service,characteristic,base64,id)
            ensureReply(v,deviceId,service,characteristic)
            return {acceptedBytes:size}
          })
        })
      },
      subscribe(options:GattRead, onValue:(data:ArrayBuffer)=>void) {
        return nativeCall<GattSubscription>('bluetooth.subscribe',()=>{
          if(typeof onValue!=='function')throw new NativeIssue('execution_failed','请提供数据回调。')
          const {deviceId,signal}=options,service=access.uuid(options.serviceId),characteristic=access.uuid(options.characteristicId)
          const key=JSON.stringify([service,characteristic])
          return run(deviceId,options,async(manager,session,id,guard)=>{
            if(!manager.monitorCharacteristicForDevice)throw unsupported()
            if(session.listening.has(key))throw new NativeIssue('unavailable','此连接的这一特征已经订阅。')
            let sub:{remove():void}|undefined,closed=false,failed=false,registered=false
            const warn=()=>{capabilityFailure('bluetooth.subscribe.event',Platform.OS,'unavailable','蓝牙订阅回调未完成。')}
            const remove=()=>{const listener=sub;sub=undefined;listener?.remove()}
            const close=()=>{
              if(closed){remove();return}
              closed=true
              signal?.removeEventListener('abort',silentClose);session.listening.delete(key);session.close.delete(silentClose)
              remove()
            }
            const silentClose=()=>{try{close()}catch{warn()}}
            try {
              session.listening.add(key);session.close.add(silentClose)
              signal?.addEventListener('abort',silentClose,{once:true})
              sub=manager.monitorCharacteristicForDevice(deviceId,service,characteristic,(err,v)=>{
                if(closed || signal?.aborted)return
                if(err){failed=true;silentClose();if(registered)warn();return}
                try {
                  const data=fromNative(ensureReply(v,deviceId,service,characteristic).value)
                  void Promise.resolve(onValue(data)).catch(warn)
                } catch { warn() }
              },id)
              if(!sub || typeof sub.remove!=='function')throw damaged()
              registered=true
              guard()
              if(closed || failed){remove();throw unavailable()}
              return {unsubscribe:()=>nativeCall('bluetooth.unsubscribe',async()=>{close()})}
            } catch(e){silentClose();throw e}
            finally{if(closed){session.close.delete(silentClose);signal?.removeEventListener('abort',silentClose)}}
          })
        })
      },
    },
  }
}
