import { NativeIssue, type NativeWait } from '../../platform/wechat.ts'

/** 仅提供 NDEF 类型和数据；不返回设备/标签序列号，不自动解释或打开内容。 */
export type NdefRecord = { type: Uint8Array; payload: Uint8Array }
function bytes(input: unknown, limit: number): Uint8Array {
  if (input instanceof ArrayBuffer && input.byteLength<=limit) return new Uint8Array(input.slice(0))
  if (input instanceof Uint8Array && input.length<=limit) return Uint8Array.from(input)
  if (Array.isArray(input) && input.length<=limit && input.every(n=>Number.isInteger(n)&&n>=0&&n<=255)) return Uint8Array.from(input)
  throw new NativeIssue('execution_failed','NDEF 字段格式不正确或超过大小上限。')
}
/** 原生工具常以数组提供字节；微信回调则提供 ArrayBuffer。保留内容和顺序。 */
export function records(raw: unknown): NdefRecord[] {
  if(!Array.isArray(raw)||!raw.length) throw new NativeIssue('unavailable','标签没有可读的 NDEF 消息。')
  if(raw.length>256) throw new NativeIssue('execution_failed','NDEF 记录过多。')
  let remaining=1_048_576
  return raw.map(item=>{
    if (!item||typeof item!=='object') throw new NativeIssue('execution_failed')
    const kind=item.type
    const type=typeof kind==='string' && /^[\x20-\x7e]{0,255}$/.test(kind) ?
      Uint8Array.from(kind,(c:string)=>c.charCodeAt(0)) : bytes(kind,255)
    const payload=bytes(item.payload,remaining)
    remaining-=payload.byteLength
    return {type,payload}
  })
}
/** 管理单次前台读取的总超时、用户取消和迟到回调。 */
export function readWait({signal,timeoutMs=30_000}:NativeWait) {
  if (!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>120_000) throw new NativeIssue('execution_failed','读取时限为 1 至 120000 毫秒。')
  if (signal?.aborted) throw new NativeIssue('cancelled')
  let reason:NativeIssue|undefined,reject!: (e:NativeIssue)=>void
  const denied=new Promise<never>((_,no)=>{reject=no})
  // 即便调用宿主前出错，也不产生未处理的拒绝。
  void denied.catch(()=>{})
  const stop=(cause:NativeIssue)=>{if(!reason){reason=cause;reject(cause)}}
  const cancel=()=>stop(new NativeIssue('cancelled'))
  const timer=setTimeout(()=>stop(new NativeIssue('unavailable','未在时限内读到 NDEF 标签。')),timeoutMs)
  signal?.addEventListener('abort',cancel,{once:true})
  return {
    race:<T>(p:Promise<T>)=>Promise.race([p,denied]),
    check:()=>{if(reason)throw reason}, cancel,
    dispose:()=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel)},
  }
}
