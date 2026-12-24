import { NativeIssue, optional, type NativeWait } from '../../platform/wechat.ts'

export type Peripheral = { id: string; vendorId: number; productId: number }
export type UsbFilter = { vendorId:number; productId?:number }
export type IrSignal = { carrierHz:number; patternUs: readonly number[] }
export type Release = () => Promise<void>
export type Driver = {
  platform:string
  active():boolean
  onLeave(fn:()=>void):()=>void
  torch?(signal:AbortSignal):Promise<Release>
  list?():Promise<Peripheral[]>
  request?(filters:readonly UsbFilter[]):Promise<Peripheral>
  prepareUsb?(id:string,signal:AbortSignal):Promise<void>
  open?(id:string,signal:AbortSignal):Promise<Release>
  ir?():Promise<{send:boolean;receive:boolean}>
  transmit?(signal:IrSignal):Promise<void>
  receive?(signal:AbortSignal):Promise<IrSignal>
}
export function missing():never{throw new NativeIssue('unsupported','当前设备或平台尚未开放这项能力。')}
function checkActive(d:Driver){if(!d.active())throw new NativeIssue('unavailable','请在前台通过按钮触发。')}
const named=(s:unknown)=>typeof s==='string'&&s.length>0&&s.length<=128&&!s.includes('\0')
const usbWord=(n:unknown)=>Number.isInteger(n)&&(n as number)>=0&&(n as number)<=65535
function checkedUsb(v:Peripheral):Peripheral{
  if(!v||!named(v.id)||!usbWord(v.vendorId)||!usbWord(v.productId))throw new NativeIssue('unavailable','系统未返回有效 USB 设备。')
  return {id:v.id,vendorId:v.vendorId,productId:v.productId}
}
export function checkedIr(v:IrSignal):IrSignal {
  if(!v||!Number.isInteger(v.carrierHz)||v.carrierHz<=0||v.carrierHz>2147483647||
    !Array.isArray(v.patternUs)||!v.patternUs.length||v.patternUs.length>4096||
    v.patternUs.some(t=>!Number.isInteger(t)||t<=0)||v.patternUs.reduce((a,b)=>a+b,0)>=2_000_000)
    throw new NativeIssue('execution_failed','红外脉冲应使用正整数微秒，总长小于两秒；频率单位为 Hz。')
  return {carrierHz:v.carrierHz,patternUs:[...v.patternUs]}
}
type Acquisition={ cancel():void; stop:()=>Promise<boolean> }
function pendingTimeout(ms:number|undefined): number {
  const n=ms??30_000
  if(!Number.isFinite(n)||n<1||n>120_000)throw new NativeIssue('execution_failed','等待时间应为 1 至 120000 毫秒。')
  return n
}
/** 仅持有由此入口新获取的外设。迟到的系统授权不会创建一条无人管理的连接。 */
export function peripherals(driver:()=>Driver){
  const active=new Map<string,Acquisition>(), preparing=new Set<string>()
  async function obtain(name:string,key:string,d:Driver,start:(signal:AbortSignal)=>Promise<Release>,options:NativeWait={}){
    checkActive(d)
    if(active.has(key))throw new NativeIssue('unavailable','这个外设正被此 SDK 占用。')
    const ms=pendingTimeout(options.timeoutMs), controller=new AbortController()
    if(options.signal?.aborted)throw new NativeIssue('cancelled')
    let release:Release|undefined, closing:Promise<boolean>|undefined, finished=false, timeout=false
    let unlisten=()=>{}, timer:ReturnType<typeof setTimeout>|undefined
    let cancelWait!:(e:Error)=>void
    const interrupted=new Promise<never>((_,reject)=>{cancelWait=reject})
    const abort=()=>{controller.abort();cancelWait(new NativeIssue(timeout?'unavailable':'cancelled'))}
    const stop=():Promise<boolean>=>{
      if(finished)return Promise.resolve(false)
      if(closing)return closing
      if(!release){abort(); return Promise.resolve(false)}
      const owned=release
      closing=Promise.resolve().then(owned).then(()=>{clear();return true}).finally(()=>{closing=undefined})
      return closing
    }
    const state:Acquisition={cancel:abort,stop}
    const clear=()=>{finished=true;if(timer)clearTimeout(timer);options.signal?.removeEventListener('abort',abort)
      try{unlisten()}finally{if(active.get(key)===state)active.delete(key)}}
    active.set(key,state)
    try{
      unlisten=d.onLeave(()=>{if(!release)abort();else void optional(name+'.cleanup',d,stop)})
      options.signal?.addEventListener('abort',abort,{once:true})
      timer=setTimeout(()=>{timeout=true;abort()},ms)
      const open=Promise.resolve().then(()=>{ if(controller.signal.aborted)throw new NativeIssue('cancelled');return start(controller.signal) })
        .then(async close=>{
          release=close
          if(controller.signal.aborted){await stop();throw new NativeIssue('cancelled')}
        },e=>{clear();throw e})
      // 如果系统对授权窗口不支持取消，只结束公开等待。原生资源实际归还前不允许同一 ID 被抢占。
      await Promise.race([open,interrupted])
      if(timer)clearTimeout(timer)
      options.signal?.removeEventListener('abort',abort)
      return {stop}
    }catch(e){
      if(!controller.signal.aborted&&!release)clear()
      throw e
    }
  }
  const usb={
    /** 示例：await usb.scan()。浏览器仅列出该站点已获授权的设备；不读取序列号。 */
    scan(){const d=driver();return optional('usb.scan',d,async()=>{checkActive(d);if(!d.list)return missing()
      return (await d.list()).map(checkedUsb)})},
    /** 浏览器用户点击时打开系统选择器，需要至少一个厂商过滤条件。 */
    request(filters:readonly UsbFilter[]){const d=driver();return optional('usb.request',d,async()=>{checkActive(d);if(!d.request)return missing()
      if(!Array.isArray(filters)||filters.length<1||filters.length>32||filters.some(f=>!f||!usbWord(f.vendorId)||(f.productId!==undefined&&!usbWord(f.productId))))
        throw new NativeIssue('execution_failed','请提供目标设备的 USB 厂商 ID，可选产品 ID。')
      return checkedUsb(await d.request(filters.map(f=>({vendorId:f.vendorId,...(f.productId===undefined?{}:{productId:f.productId})}))))})},
    /** 示例：const c = await usb.connect(selected.id); if(c.ok) await c.value.close()。 */
    connect(id:string,options:NativeWait={}){const d=driver();return optional('usb.connect',d,async()=>{
      if(!named(id))throw new NativeIssue('execution_failed','请选择本次列出的 USB 设备。')
      if(!d.open)return missing()
      const key='usb:'+id, budget=pendingTimeout(options.timeoutMs), end=Date.now()+budget
      if(preparing.has(key)||active.has(key))throw new NativeIssue('unavailable','这个外设已在连接或使用中。')
      checkActive(d)
      if(options.signal?.aborted)throw new NativeIssue('cancelled')
      if(d.prepareUsb){
        // 授权对话框可能让 Android 临时暂停应用。此阶段尚未打开外设，恢复前台后才建立连接。
        preparing.add(key)
        const pending=new AbortController()
        let expired=false, interrupt!:(e:Error)=>void
        const cancelled=new Promise<never>((_,reject)=>{interrupt=reject})
        const abort=()=>{pending.abort();interrupt(new NativeIssue(expired?'unavailable':'cancelled'))}
        const timer=setTimeout(()=>{expired=true;abort()},budget)
        options.signal?.addEventListener('abort',abort,{once:true})
        try{await Promise.race([d.prepareUsb(id,pending.signal),cancelled])}
        finally{clearTimeout(timer);options.signal?.removeEventListener('abort',abort);preparing.delete(key)}
      }
      const remaining=end-Date.now()
      if(remaining<1)throw new NativeIssue('unavailable','设备授权超时。')
      const lease=await obtain('usb',key,d,signal=>d.open!(id,signal),{signal:options.signal,timeoutMs:remaining})
      return {id,close:()=>optional('usb.close',d,lease.stop)}
    })},
  }
  const flashlight={
    /** 示例：从按钮回调 await flashlight.on()。退到后台或 off() 会释放本入口打开的灯。 */
    on(options:NativeWait={}){const d=driver();return optional('flashlight.on',d,async()=>{
      if(!d.torch)return missing();await obtain('flashlight','torch',d,d.torch,options)
    })},
    off(){const d=driver();return optional('flashlight.off',d,async()=>await active.get('torch')?.stop()??false)},
  }
  const infrared={
    /** 发送和接收独立报告。没有红外端口并不等于检测失败。 */
    isSupported(){const d=driver();return optional('infrared.isSupported',d,async()=>{
      if(!d.ir)return {send:false,receive:false};const v=await d.ir()
      return {send:v?.send===true && !!d.transmit,receive:v?.receive===true && !!d.receive}
    })},
    send(wave:IrSignal){const d=driver();return optional('infrared.send',d,async()=>{checkActive(d)
      const value=checkedIr(wave)
      if(!d.transmit||!(await d.ir?.())?.send)return missing()
      checkActive(d);await d.transmit(value)
    })},
    receive(options:NativeWait={}){const d=driver();return optional('infrared.receive',d,async()=>{
      checkActive(d);if(!d.receive||!(await d.ir?.())?.receive)return missing()
      let result:IrSignal|undefined
      const p=await obtain('infrared','ir:receive',d,async signal=>{
        result=checkedIr(await d.receive!(signal));return async()=>{}
      },options)
      await p.stop()
      return result!
    })},
  }
  return {usb,flashlight,infrared}
}
/** 默认不加载原生代码。示例附带的可选 Expo 模块提供 Android USB Host、Consumer IR 和两端的手电筒。 */
export type NativePeripheralHost={
  listUsb?():Promise<Peripheral[]>
  authorizeUsb?(id:string,attempt:string):Promise<boolean>; cancelUsbAuthorization?(attempt:string):Promise<void>
  openUsb?(id:string):Promise<boolean>; closeUsb?(id:string):Promise<void>
  setTorch?(on:boolean):Promise<boolean>
  hasInfraredEmitter?():Promise<boolean>; transmitInfrared?(carrierHz:number, patternUs:number[]):Promise<void>
}
export type InfraredReceiver = {capture(signal:AbortSignal):Promise<IrSignal>}
