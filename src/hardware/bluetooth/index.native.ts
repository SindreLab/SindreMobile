import { hosts, type NativeBleManager } from '../wireless/index.ts'
import { AppState, PermissionsAndroid, Platform, nativeCall } from '../wireless/runtime.native.ts'
import { requirePermission } from '../../system/permission/index.native.ts'
import { checkedText, NativeIssue, type NativeWait } from '../../platform/wechat.ts'
import type { BluetoothDevice, BluetoothScan } from './index.ts'
import type { BleCharacteristic,BleService,GattRead,GattService,GattSubscription,GattWrite } from './gatt.ts'
export type { BluetoothDevice, BluetoothScan } from './index.ts'
export type { BleCharacteristic,BleService,GattRead,GattService,GattSubscription,GattTarget,GattWrite } from './gatt.ts'

let manager:NativeBleManager|undefined, busy=false, staleScan=false
const owned=new Map<string,{remove():void}>(), pending=new Set<string>()
function aborted(signal?:AbortSignal) { if(signal?.aborted) throw new NativeIssue('cancelled') }
async function exclusive<T>(task:()=>Promise<T>) {
  if(busy)throw new NativeIssue('unavailable','已有蓝牙操作，请等待结束。')
  busy=true
  try { return await task() } finally { busy=false }
}
function bounded<T>(p:Promise<T>,ms:number,signal?:AbortSignal):Promise<T> {
  if(signal?.aborted){void p.catch(()=>{});return Promise.reject(new NativeIssue('cancelled'))}
  return new Promise((yes,no)=>{
    const abort=()=>{clear();no(new NativeIssue('cancelled'))}
    const timer=setTimeout(()=>{clear();no(new NativeIssue('unavailable','等待蓝牙宿主超时。'))},ms)
    const clear=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
    signal?.addEventListener('abort',abort,{once:true})
    p.then(x=>{clear();yes(x)},e=>{clear();no(e)})
  })
}
async function getManager(signal?:AbortSignal) {
  aborted(signal)
  const factory=hosts().bluetooth
  if(!factory)throw new NativeIssue('unsupported','此应用未接入原生 BLE 模块。')
  await bounded(requirePermission('bluetooth'),3500,signal)
  aborted(signal)
  manager??=factory()
  const state=await bounded(manager.state(),3500,signal)
  if(state==='Unauthorized')throw new NativeIssue('permission_denied')
  if(state==='Unsupported')throw new NativeIssue('unsupported')
  if(state!=='PoweredOn')throw new NativeIssue('unavailable','请检查蓝牙开关；SDK 不会替你开启。')
  return manager
}
function validDuration(ms:number,max:number) {
  if(!Number.isInteger(ms)||ms<1||ms>max)throw new NativeIssue('execution_failed','蓝牙操作时长超出范围。')
}
function uuid(s:string) {
  if(typeof s!=='string')throw new NativeIssue('execution_failed','服务 UUID 无效。')
  if(/^(?:[\da-f]{4}|[\da-f]{8})$/i.test(s))return s.toLowerCase().padStart(8,'0')+'-0000-1000-8000-00805f9b34fb'
  if(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(s))return s.toLowerCase()
  throw new NativeIssue('execution_failed','服务 UUID 无效。')
}
/** 前台失焦或切后台时主动撤销本轮发现；不依赖下一次 JS 定时器被唤醒。 */
async function foregroundScan(options:BluetoothScan) {
  aborted(options.signal)
  if(AppState.currentState!=='active')throw new NativeIssue('unavailable','请回到应用前台再搜索蓝牙。')
  const controller=new AbortController(),abort=()=>controller.abort()
  const listener=AppState.addEventListener('change',state=>{if(state!=='active')abort()})
  try {
    options.signal?.addEventListener('abort',abort,{once:true})
    if(AppState.currentState!=='active' || options.signal?.aborted)abort()
    return await scan({...options,signal:controller.signal})
  } finally { options.signal?.removeEventListener('abort',abort); listener.remove() }
}
async function scan({durationMs=4000,services,signal}:BluetoothScan) {
  validDuration(durationMs,15000)
  if(services && !Array.isArray(services))throw new NativeIssue('execution_failed','服务列表无效。')
  const filter=services?.length?services.map(uuid):null
  if(staleScan)throw new NativeIssue('unavailable','上一轮原生搜索尚未结束。')
  const ble=await getManager(signal)
  aborted(signal)
  const devices=new Map<string,BluetoothDevice>()
  let active=true, started=false
  let fault!:(e:unknown)=>void
  const errors=new Promise<never>((_,no)=>{fault=no})
  let sleep:ReturnType<typeof setTimeout>|undefined, settled=false
  const beginning=Promise.resolve().then(()=>{
    aborted(signal); started=true
    return ble.startDeviceScan(filter,{allowDuplicates:false},(e,d)=>{
      if(!active)return
      if(e){fault(new NativeIssue('unavailable','原生蓝牙搜索中断。'));return}
      if(!d || typeof d.id!=='string' || !d.id || (!devices.has(d.id)&&devices.size>=128))return
      const previous=devices.get(d.id),name=d.localName||d.name||previous?.name
      const rssi=typeof d.rssi==='number'&&Number.isFinite(d.rssi)?d.rssi:previous?.rssi
      devices.set(d.id,{id:d.id,...(typeof name==='string'&&name?{name}:{}),...(rssi!==undefined?{rssi}:{})})
    })
  }).finally(()=>{settled=true})
  try {
    await bounded(Promise.race([beginning,errors]),3500,signal)
    await bounded(Promise.race([new Promise<void>(yes=>{sleep=setTimeout(yes,durationMs)}),errors]),durationMs+1000,signal)
    return [...devices.values()]
  } finally {
    active=false;clearTimeout(sleep)
    if(started){
      // 原生 start 尚未结算时，不能让迟到的 stop 中断下一轮扫描。
      if(!settled){staleScan=true;void beginning.catch(()=>{}).then(()=>ble.stopDeviceScan()).then(()=>{staleScan=false},()=>{})}
      const stopping=Promise.resolve().then(()=>ble.stopDeviceScan())
      try { await bounded(stopping,1800) }
      catch { staleScan=true;if(settled)void stopping.then(()=>{staleScan=false},()=>{});throw new NativeIssue('unavailable','蓝牙搜索结束，但尚未确认停止。') }
    }
  }
}
async function connect(id:string,{timeoutMs=10_000,signal}:NativeWait) {
  checkedText(id,'请选择一个蓝牙设备。');validDuration(timeoutMs,30000);aborted(signal)
  const ble=await getManager(signal)
  if(owned.has(id)||pending.has(id)||await bounded(ble.isDeviceConnected(id),3500,signal))throw new NativeIssue('unavailable','设备已有活动连接，未接管。')
  aborted(signal)
  let dropped=false,settled=false
  let sub:{remove():void}|undefined
  sub=ble.onDeviceDisconnected(id,(_,d)=>{
    if(d && d.id!==id)return
    dropped=true
    if(sub && owned.get(id)===sub){owned.delete(id);sub.remove()}
  })
  let initiated=false, quarantined=false
  const opening=Promise.resolve().then(()=>{aborted(signal);if(dropped)throw new NativeIssue('unavailable');initiated=true;return ble.connectToDevice(id,{autoConnect:false,timeout:timeoutMs})})
    .finally(()=>{settled=true})
  pending.add(id)
  try{
    const peer=await bounded(opening,timeoutMs+1000,signal)
    if(peer?.id!==id||dropped)throw new NativeIssue('unavailable','未确认选定设备的连接。')
    if(!await bounded(ble.isDeviceConnected(id),3500,signal)||dropped)throw new NativeIssue('unavailable','选定设备尚未连接。')
    owned.set(id,sub); return {id}
  }catch(error){
    if(initiated && !dropped){
      let closeDone=false
      const closing=Promise.resolve().then(()=>ble.cancelDeviceConnection(id)).finally(()=>{closeDone=true})
      await bounded(closing,1800).catch(()=>{})
      if(!settled || !closeDone){
        // 在迟到的连接以及对应取消都已核实前，不允许同一 ID 再次连接。
        quarantined=true
        void Promise.allSettled([opening,closing]).then(async([result])=>{
          if(result.status==='fulfilled' && await ble.isDeviceConnected(id))await ble.cancelDeviceConnection(id)
          pending.delete(id)
        }).catch(()=>{})
      }
    }
    sub.remove();throw error
  }finally{if(!quarantined)pending.delete(id)}
}
async function disconnect(id:string) {
  checkedText(id,'请选择已连接的蓝牙设备。')
  const sub=owned.get(id)
  if(!sub||!manager)throw new NativeIssue('unavailable','未持有该连接。')
  // 释放 SDK 自己的连接不要求重新弹权限。
  await bounded(manager.cancelDeviceConnection(id),3500)
  if(owned.get(id)===sub){owned.delete(id);sub.remove()}
  return {id}
}
let pairPending=false
/** 不代填 PIN。Android 原生宿主可选；系统接受、已连接都不能代替对目标 ID 的已配对回读。 */
async function pair(id:string,{signal,timeoutMs=90_000}:NativeWait) {
  checkedText(id,'请选择要配对的设备。');validDuration(timeoutMs,120_000);aborted(signal)
  if (Platform.OS!=='android' || !hosts().pairing) throw new NativeIssue('unsupported','此端未接入 Android 系统配对。')
  if (AppState.currentState!=='active') throw new NativeIssue('unavailable','请在应用前台点击配对。')
  if (!/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(id)) throw new NativeIssue('execution_failed','无效的 Android 蓝牙设备编号。')
  if(pairPending) throw new NativeIssue('unavailable','上一次系统配对尚未结束。')
  const driver=hosts().pairing!
  pairPending=true
  let abandoned=false
  const ensureCurrent=()=>{aborted(signal);if(abandoned)throw new NativeIssue('cancelled')}
  const job=(async()=>{
    if (Number(Platform.Version)>=31 && !await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT))
      throw new NativeIssue('permission_denied','请先允许连接附近设备。')
    ensureCurrent()
    await driver.start({showAlert:false})
    const bonded=async()=>(await driver.getBondedPeripherals()).some(peer=>peer.id?.toLowerCase()===id.toLowerCase())
    ensureCurrent()
    if (await bonded()) return {id}
    ensureCurrent()
    if(AppState.currentState!=='active')throw new NativeIssue('unavailable','请在应用前台点击配对。')
    await driver.createBond(id)
    ensureCurrent()
    if(!await bonded())throw new NativeIssue('unavailable','系统未确认指定设备已配对。')
    return {id}
  })().finally(()=>{pairPending=false})
  // 超时/取消只停止等待，不撤销系统弹框；迟到的原生回调不会授权另一次调用。
  try{return await bounded(job,timeoutMs,signal)}finally{abandoned=true}
}
// 原生 GATT 读写/订阅不借用微信驱动；保持公开 API 及准确的能力结果。
const noGatt=<T>(action:string)=>nativeCall<T>('bluetooth.'+action,async()=>{throw new NativeIssue('unsupported','本原生入口尚未接入 GATT 特征操作。')})
export const bluetooth={
  pair:(id:string,options:NativeWait={})=>nativeCall('bluetooth.pair',()=>pair(id,options)),
  scan:(options:BluetoothScan={})=>nativeCall('bluetooth.scan',()=>exclusive(()=>foregroundScan(options))),
  connect:(id:string,options:NativeWait={})=>nativeCall('bluetooth.connect',()=>exclusive(()=>connect(id,options))),
  disconnect:(id:string)=>nativeCall('bluetooth.disconnect',()=>exclusive(()=>disconnect(id))),
  getServices:(_id:string)=>noGatt<BleService[]>('getServices'),
  getCharacteristics:(_target:GattService)=>noGatt<BleCharacteristic[]>('getCharacteristics'),
  read:(_options:GattRead)=>noGatt<ArrayBuffer>('read'),
  write:(_options:GattWrite)=>noGatt<{acceptedBytes:number}>('write'),
  subscribe:(_options:GattRead,_receive:(data:ArrayBuffer)=>void)=>noGatt<GattSubscription>('subscribe'),
}
