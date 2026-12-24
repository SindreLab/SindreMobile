import { AppState, nativeCall } from '../wireless/runtime.native.ts'
import { NativeIssue, type NativeWait } from '../../platform/wechat.ts'
import type { Result } from '../../platform/capability.ts'
import { readWait, records } from './records.ts'
import type { NfcHost } from './index.ts'
export type { NfcHost } from './index.ts'
export type { NdefRecord } from './records.ts'

type Driver={start:()=>Promise<void>;supported:()=>Promise<boolean>;request:()=>Promise<unknown>;tag:()=>Promise<{ndefMessage?:unknown}|null>;cancel:()=>Promise<void>}
let driver:Driver|undefined, busy=false
/** 原生入口绑定官方公开接口，例如 setNativeNfcHost(NfcManager, NfcTech.Ndef)。未绑定时不加载原生插件。 */
export function setNativeNfcHost<T extends string>(api?:NfcHost<T>,tech?:T):Result<void> {
  if(busy)return {ok:false,reason:'unavailable',message:'请先结束当前 NFC 会话。'}
  if(api && (tech!=='Ndef'||['start','isSupported','requestTechnology','getTag','cancelTechnologyRequest'].some(k=>typeof api[k as keyof NfcHost<T>]!=='function')))
    return {ok:false,reason:'execution_failed',message:'请提供 NFC 宿主及其 Ndef 技术枚举。'}
  driver=api && tech ? {start:()=>api.start(),supported:()=>api.isSupported(tech),request:()=>api.requestTechnology(tech,{alertMessage:'请将手机靠近 NDEF 标签'}),
    tag:()=>api.getTag(),cancel:()=>api.cancelTechnologyRequest({throwOnError:true})} : undefined
  return {ok:true,value:undefined}
}
async function read(options:NativeWait) {
  const api=driver
  if(!api)throw new NativeIssue('unsupported','原生应用未绑定 NFC 宿主。')
  if(busy||AppState.currentState!=='active')throw new NativeIssue('unavailable','请在前台进行一次 NFC 读取。')
  const wait=readWait(options)
  busy=true
  let sub:{remove():void}|undefined, request:Promise<unknown>|undefined, owns=false, rejected=false
  try{
    sub=AppState.addEventListener('change',s=>{if(s==='background')wait.cancel()})
    if(!await wait.race(api.supported()))throw new NativeIssue('unsupported','设备没有可用的 NDEF 读取能力。')
    await wait.race(api.start());wait.check()
    request=api.request().then(v=>{owns=true;return v},e=>{rejected=true;throw e})
    await wait.race(request);wait.check()
    const tag=await wait.race(api.tag())
    return records(tag?.ndefMessage)
  }catch(e){
    if(e instanceof NativeIssue)throw e
    const name=e instanceof Error?e.constructor.name:''
    if(name==='UserCancel')throw new NativeIssue('cancelled')
    if(name==='SessionTimeout'||name==='RadioDisabled'||name==='TagConnectionLost')throw new NativeIssue('unavailable')
    throw e
  }finally{
    wait.dispose()
    try { sub?.remove() } finally {
      if(request && !rejected) {
      // 绑定的宿主必须专供本 SDK 前台扫描。取消原生等待，不在它释放旧会话前开始新扫描。
      const cleanup=Promise.all([Promise.resolve().then(()=>api.cancel()),request.catch(()=>{})]).then(()=>{busy=false})
      let timer:ReturnType<typeof setTimeout>|undefined
      try { await Promise.race([cleanup,new Promise<never>((_,no)=>{timer=setTimeout(()=>no(new NativeIssue('unavailable','尚未确认 NFC 会话已释放。')),2500)})]) }
      catch(e){if(owns && !(e instanceof NativeIssue))throw new NativeIssue('unavailable','NFC 会话未正常释放。');throw e}
      finally{clearTimeout(timer)}
      }else busy=false
    }
  }
}
export const nfc={read:(options:NativeWait={})=>nativeCall('nfc.read',()=>read(options))}
