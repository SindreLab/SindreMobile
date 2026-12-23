import { method, native, NativeIssue, optional, wechat, issue, type NativeWait, type WechatContext } from '../../platform/wechat.ts'
import { capabilityFailure } from '../../platform/capability.ts'
import { readWait, records, type NdefRecord } from './records.ts'
export type { NdefRecord } from './records.ts'

/** 与 react-native-nfc-manager 的公开 Ndef API 对应；绑定不自动扫描。 */
export interface NfcHost<T extends string> {
  start(): Promise<void>
  isSupported(tech:T): Promise<boolean>
  requestTechnology(tech:T,options:{alertMessage:string}): Promise<unknown>
  getTag(): Promise<{ndefMessage?:unknown}|null>
  cancelTechnologyRequest(options:{throwOnError:boolean}): Promise<void>
}
export function setNativeNfcHost<T extends string>(_host?:NfcHost<T>,_tech?:T) {
  return capabilityFailure<void>('nfc.bind',wechat().platform,'unsupported','此端不使用原生 NFC 宿主。')
}
let reading=false
type Hook = (fn:(event: {messages?: unknown[]})=>void)=>void
type VoidHook = (fn:()=>void)=>void

/** 微信可把每个 NDEF 消息包装在 records 数组内；原始记录数组同样接受，不读取标签 ID。 */
function unpack(raw:unknown):NdefRecord[] {
  if(!Array.isArray(raw) || !raw.length) throw new NativeIssue('unavailable','标签没有可读的 NDEF 消息。')
  if(raw.length>256)throw new NativeIssue('execution_failed')
  const flat:unknown[]=[]
  for (const item of raw) {
    const part=Array.isArray(item?.records)?item.records:Array.isArray(item)?item:[item]
    if(flat.length+part.length>256)throw new NativeIssue('execution_failed')
    flat.push(...part)
  }
  return records(flat)
}
async function read(host:WechatContext,options:NativeWait) {
  if (host.platform!=='WEAPP') throw new NativeIssue('unsupported','此端未接入 NDEF 标签读取。')
  if(reading)throw new NativeIssue('unavailable','上次 NFC 读取或清理尚未结束。')
  const adapter=method<()=>Record<string,unknown>>(host,'getNFCAdapter')()
  if(!adapter)throw new NativeIssue('unsupported')
  const ctx={...host,runtime:adapter}
  const on=method<Hook>(ctx,'onDiscovered'),off=method<Hook>(ctx,'offDiscovered')
  const onHide=method<VoidHook>(host,'onAppHide'),offHide=method<VoidHook>(host,'offAppHide')
  const begin=method<(options:{success:()=>void;fail:(cause:unknown)=>void})=>void>(ctx,'startDiscovery')
  method(ctx,'stopDiscovery')
  const wait=readWait(options)
  let accept!:(data:{messages?:unknown[]})=>void
  const found=new Promise<{messages?:unknown[]}>(resolve=>{accept=resolve})
  let pending:Promise<void>|undefined,owns=false,registered=false,hide=false
  const stop=()=>native(ctx,'stopDiscovery',{}, {timeoutMs:2500},()=>{reading=false})
  reading=true
  try {
    on(accept);registered=true
    onHide(wait.cancel);hide=true
    wait.check()
    pending=new Promise<void>((yes,no)=>begin({success:()=>{owns=true;yes()},fail:e=>no(issue(e))}))
    const [,event]=await wait.race(Promise.all([pending,found]))
    return unpack(event?.messages)
  } finally {
    wait.dispose()
    try {
      try { if(registered)off(accept) } finally { if(hide)offHide(wait.cancel) }
    } finally {
      if(owns) { try{await stop();reading=false}catch{throw new NativeIssue('unavailable','尚未确认 NFC 会话已释放。')} }
      else if(pending) {
        // start 可能在取消后才成功；确认归属并收尾后才允许下一次读取，不关闭其他应用代码的会话。
        void pending.then(stop,()=>{}).then(()=>{reading=false},()=>{})
      } else reading=false
    }
  }
}
export const nfc={
  /** 示例：在点击事件中 await nfc.read()，取回一张标签的 NDEF 记录，不写标签。 */
  read(options:NativeWait={}) {const host=wechat();return optional('nfc.read',host,()=>read(host,options))}
}
