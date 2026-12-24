import { AppState, Platform } from '../wireless/runtime.native.ts'
import { NativeIssue } from '../../platform/wechat.ts'
import { missing, peripherals, type Driver, type NativePeripheralHost, type InfraredReceiver } from './core.ts'
export type { Peripheral, UsbFilter, IrSignal } from './core.ts'

export type { NativePeripheralHost, InfraredReceiver } from './core.ts'
let bindings:NativePeripheralHost|undefined, receiver:InfraredReceiver|undefined
/** 在原生应用启动时绑定一次，宿主不含的功能独立降级。只读真实外设可挂接单次红外接收。 */
export function setNativePeripheralHost(host?:NativePeripheralHost,externalReceiver?:InfraredReceiver){bindings=host;receiver=externalReceiver;return {ok:true as const,value:undefined}}
let authorizationAttempt=0
function driver():Driver{
  const native=bindings, ext=receiver, android=Platform.OS==='android'
  const d:Driver={platform:Platform.OS,active:()=>AppState.currentState==='active',
    onLeave(fn){const s=AppState.addEventListener('change',v=>{if(v==='background')fn()});return ()=>s.remove()},
    async ir(){return {send:!!(android&&native?.hasInfraredEmitter&&await native.hasInfraredEmitter()),receive:!!ext}},
    ...(ext?{receive:(s:AbortSignal)=>ext.capture(s)}:{}),
  }
  const checked=async<T>(work:()=>Promise<T>):Promise<T>=>{
    try{return await work()}catch(e){
      const code=e && typeof e==='object' && 'code' in e?e.code:undefined
      if(code==='ERR_SINDRE_PERMISSION')throw new NativeIssue('permission_denied')
      if(code==='ERR_SINDRE_UNSUPPORTED')return missing()
      if(code==='ERR_SINDRE_UNAVAILABLE')throw new NativeIssue('unavailable')
      if(code==='ERR_SINDRE_CANCELLED')throw new NativeIssue('cancelled')
      throw e
    }
  }
  if(android&&native?.listUsb&&native.openUsb&&native.closeUsb){
    d.list=()=>checked(()=>native.listUsb!())
    if(native.authorizeUsb&&native.cancelUsbAuthorization){
      d.prepareUsb=async(id,signal)=>{
        if(signal.aborted)throw new NativeIssue('cancelled')
        const attempt='usb-consent-'+(++authorizationAttempt)
        const abandon=()=>{void native.cancelUsbAuthorization!(attempt).catch(()=>{})}
        signal.addEventListener('abort',abandon,{once:true})
        try{
          if(!await checked(()=>native.authorizeUsb!(id,attempt)))throw new NativeIssue('permission_denied')
          if(signal.aborted)throw new NativeIssue('cancelled')
          if(AppState.currentState!=='active')await new Promise<void>((resolve,reject)=>{
            const onAbort=()=>{end();reject(new NativeIssue('cancelled'))}
            const end=()=>{obs.remove();signal.removeEventListener('abort',onAbort)}
            const obs=AppState.addEventListener('change',state=>{if(state==='active'){end();resolve()}})
            signal.addEventListener('abort',onAbort,{once:true})
            if(signal.aborted)onAbort()
            else if(AppState.currentState==='active'){end();resolve()}
          })
        }finally{signal.removeEventListener('abort',abandon)}
      }
    }
    d.open=async(id,signal)=>{
      if(signal.aborted)throw new NativeIssue('cancelled')
      if(!await checked(()=>native.openUsb!(id)))throw new NativeIssue('unavailable','未打开所选 USB 设备。')
      return ()=>checked(()=>native.closeUsb!(id))
    }
  }
  if(native?.setTorch){
    d.torch=async signal=>{
      if(signal.aborted)throw new NativeIssue('cancelled')
      if(!await checked(()=>native.setTorch!(true)))throw new NativeIssue('unavailable','未能打开手电筒。')
      return async()=>{if(!await checked(()=>native.setTorch!(false)))throw new NativeIssue('unavailable','未能关闭手电筒。')}
    }
  }
  if(android&&native?.transmitInfrared) d.transmit=signal=>checked(()=>native.transmitInfrared!(signal.carrierHz,[...signal.patternUs]))
  return d
}
export const {usb,flashlight,infrared}=peripherals(driver)
