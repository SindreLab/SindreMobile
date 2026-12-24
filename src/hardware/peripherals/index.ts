import { NativeIssue, wechat } from '../../platform/wechat.ts'
import { missing, peripherals, type Driver, type Peripheral, type UsbFilter } from './core.ts'
export type { Peripheral, UsbFilter, IrSignal, NativePeripheralHost, InfraredReceiver } from './core.ts'

/** 无原生宿主的构建仍可导入；调用不会加载不兼容原生依赖。 */
export function setNativePeripheralHost(_host?:import('./core.ts').NativePeripheralHost,_receiver?:import('./core.ts').InfraredReceiver) {
  return {ok:false as const,reason:'unsupported' as const,message:'此端不加载原生外设驱动。'}
}
type WebDevice={vendorId:number;productId:number;opened:boolean;open():Promise<void>;close():Promise<void>}
type BrowserUsb={getDevices():Promise<WebDevice[]>;requestDevice(options:{filters:readonly UsbFilter[]}):Promise<WebDevice>}
let id=0
const ids=new WeakMap<WebDevice,string>(), visible=new Map<string,WebDevice>()
function describe(v:WebDevice):Peripheral{
  let key=ids.get(v)
  if(!key){key='usb-'+(++id).toString(36);ids.set(v,key)}
  visible.set(key,v)
  return {id:key,vendorId:v.vendorId,productId:v.productId}
}
function checked<T>(v:T|undefined,msg:string):T{if(!v)throw new NativeIssue('unavailable',msg);return v}
function driver():Driver{
  const {platform}=wechat()
  const d:Driver={platform,active:()=>platform!=='H5'||(typeof document!=='undefined'&&document.visibilityState==='visible'),
    onLeave(fn){
      if(typeof document==='undefined'||typeof window==='undefined')return missing()
      const changed=()=>{if(document.visibilityState!=='visible')fn()}
      document.addEventListener('visibilitychange',changed);window.addEventListener('pagehide',fn)
      return ()=>{document.removeEventListener('visibilitychange',changed);window.removeEventListener('pagehide',fn)}
    }}
  if(platform!=='H5'||!globalThis.isSecureContext||typeof navigator==='undefined')return d
  const u=(navigator as Navigator & {usb?:BrowserUsb}).usb
  if(u?.getDevices){
    d.list=async()=>{const devices=await u.getDevices();visible.clear();return devices.map(describe)}
    if(u.requestDevice)d.request=async filters=>{
      try{return describe(await u.requestDevice({filters}))}catch(e){
        if(e && typeof e==='object' && 'name'in e && e.name==='NotFoundError')throw new NativeIssue('cancelled')
        throw e
      }
    }
    d.open=async(key,signal)=>{
      const selected=checked(visible.get(key),'请重新选择当前站点获准访问的设备。')
      if(!(await u.getDevices()).includes(selected))throw new NativeIssue('unavailable','该设备已移除或授权已撤销。')
      if(signal.aborted)throw new NativeIssue('cancelled')
      if(selected.opened)throw new NativeIssue('unavailable','设备被其它调用者持有。')
      await selected.open()
      if(!selected.opened)throw new NativeIssue('unavailable','系统未确认 USB 已打开。')
      return async()=>{if(selected.opened)await selected.close()}
    }
  }
  if(navigator.mediaDevices?.getUserMedia)d.torch=async signal=>{
    const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:320},height:{ideal:240}}})
    const release=async()=>{for(const t of stream.getTracks())t.stop()}
    try{
      if(signal.aborted)throw new NativeIssue('cancelled')
      const t=stream.getVideoTracks()[0]
      const caps=t?.getCapabilities?.() as (MediaTrackCapabilities & {torch?:boolean}) | undefined
      if(!caps?.torch || !t.applyConstraints)return missing()
      await t.applyConstraints({advanced:[{torch:true} as MediaTrackConstraintSet]})
      if(signal.aborted)throw new NativeIssue('cancelled')
      if((t.getSettings() as MediaTrackSettings & {torch?:boolean}).torch!==true)throw new NativeIssue('unavailable','未能确认手电筒已打开。')
      return release
    }catch(e){await release();throw e}
  }
  return d
}
export const {usb,flashlight,infrared}=peripherals(driver)
