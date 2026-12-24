import type { NearbyAdvertisement, NearbyDriver } from './index.ts'
import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'

const service = Object.freeze({ type: 'sindremobile', protocol: 'tcp', domain: 'local.' } as const)
type Published = Readonly<{ name: string }>
type Browser = {
  checkLocalNetworkAccess(opts: {type: string; protocol: 'tcp'; timeout: number}): Promise<'granted' | 'denied' | 'unknown'>
  subscribe(event: 'start' | 'stop' | 'found' | 'remove' | 'error', listener: (value: unknown) => void): () => void
  scan(opts: typeof service): void
  stop(): void
  publishService(opts: typeof service & {name: string; port: number}): Promise<Published>
  unpublishService(name: string): Promise<unknown>
  removeDeviceListeners(): void
}
export type NativeNearbyHost = Readonly<{
  platform: 'android' | 'ios'; available(): boolean; create(): Browser
  foreground(): boolean; onBackground(fn: () => void): () => void
}>
/** 显式进入分享页时公布已监听的业务端口；不会启动文件服务器或从设备资料取显示名。 */
export type NearbyAdvertiseOptions = {
  label?: string; durationMs?: number; timeoutMs?: number; signal?: AbortSignal
}
/** stop 等待系统确认撤销，closed 可观察自动到期、退到后台或撤销失败。 */
export type NearbyVisibility = { label: string; stop(): Promise<Result<void>>; closed: Promise<Result<void>> }
let host: NativeNearbyHost | undefined
let sequence = 0
const publishing = new WeakSet<NativeNearbyHost>()
/** Expo 模板已安装；自建宿主在入口注册其局域网桥。注册及查询均不启动发现或系统授权。 */
export function configureNativeNearby(value: NativeNearbyHost) { host = value }
export function nativeNearbyHost() { return host }
const success = <T>(value:T):Result<T> => ({ok:true,value})
function denied(h:NativeNearbyHost,name:string,reason:Reason):Result<never> {
  return capabilityFailure('nearby.'+name,h.platform,reason,{
    unavailable:'请回到前台并检查局域网、服务及系统权限。', permission_denied:'未获系统局域网授权。',
    cancelled:'已取消本次操作。', unsupported:'这个应用包没有原生局域网模块。', execution_failed:'局域网操作失败。',
  }[reason])
}
function classify(e:unknown):Reason {
  const code = (e as {code?:unknown}|null)?.code
  return code === -65570 || code === 'PERMISSION_DENIED' ? 'permission_denied' : 'unavailable'
}
const no = () => {}
function quiet(fn:()=>void) { try { fn() } catch { /* 不让宿主的清理异常中断其他清理 */ } }
const localPermission = (z:Browser) => z.checkLocalNetworkAccess({type:service.type,protocol:service.protocol,timeout:12})

/** 系统只浏览本 SDK 的服务类型；不向调用方泄露地址、TXT 或稳定设备 ID。 */
export function nativeDiscovery(h: NativeNearbyHost): NearbyDriver {
  return { mode:'platform_discovery', async discover({signal,windowMs,maxPeers}) {
    if(signal.aborted)return denied(h,'scan','cancelled')
    if(!h.available())return denied(h,'scan','unsupported')
    if(!h.foreground())return denied(h,'scan','unavailable')
    let z:Browser
    try { z=h.create() } catch { return denied(h,'scan','unsupported') }
    return new Promise<Result<readonly NearbyAdvertisement[]>>(resolve=>{
      const rows=new Map<string,NearbyAdvertisement>(), cleanup:(()=>void)[]=[]
      const round=++sequence
      let n=0,finished=false,requested=false,timer:ReturnType<typeof setTimeout>|undefined
      function finish(result:Result<readonly NearbyAdvertisement[]>) {
        if(finished)return
        finished=true;clearTimeout(timer)
        for(const remove of cleanup)quiet(remove)
        if(requested)quiet(()=>z.stop())
        quiet(()=>z.removeDeviceListeners())
        resolve(result)
      }
      const cancel=()=>finish(denied(h,'scan','cancelled'))
      try {
        signal.addEventListener('abort',cancel,{once:true});cleanup.push(()=>signal.removeEventListener('abort',cancel))
        cleanup.push(h.onBackground(cancel),z.subscribe('error',e=>{
          // 单个服务解析超时不代表整次类型发现失败。
          const error=e as {serviceName?:unknown; code?:unknown} | null
          if(error?.serviceName && error.code==='TIMEOUT')return
          finish(denied(h,'scan',classify(e)))
        }))
        cleanup.push(z.subscribe('found',name=>{
          if(requested && typeof name==='string' && name.length>0 && name.length<=255 && rows.size<maxPeers && !rows.has(name))
            rows.set(name,{id:'mdns-'+round+'-'+ ++n,label:name})
        }),z.subscribe('remove',name=>{if(typeof name==='string')rows.delete(name)}))
        cleanup.push(z.subscribe('start',()=>{
          if(!requested||finished||timer!==undefined)return
          timer=setTimeout(()=>finish(success([...rows.values()])),windowMs)
        }),z.subscribe('stop',()=>{
          if(!finished && requested)finish(denied(h,'scan','unavailable'))
        }))
        if(!h.foreground()||signal.aborted){cancel();return}
        void localPermission(z).then(p=>{
          if(finished)return
          if(p!=='granted'){finish(denied(h,'scan',p==='denied'?'permission_denied':'unavailable'));return}
          if(!h.foreground()||signal.aborted){cancel();return}
          requested=true;z.scan(service)
        }).catch(e=>finish(denied(h,'scan',classify(e))))
      }catch(e){finish(denied(h,'scan',classify(e)))}
    })
  }}
}

/** 例：const visible=await nearby.advertise(已打开的端口)；用户离开页面时调用 visible.value.stop()。 */
export async function advertiseNative(h:NativeNearbyHost,port:number,opts:NearbyAdvertiseOptions={}):Promise<Result<NearbyVisibility>> {
  const action='advertise', fail=(r:Reason)=>denied(h,action,r)
  const label=opts.label ?? 'SindreMobile', duration=opts.durationMs??60_000, timeout=opts.timeoutMs??30_000
  // DNS-SD 实例名最多 63 个 UTF-8 字节；避免依赖原生宿主可能没有的 TextEncoder。
  const bytes=typeof label==='string'?[...label].reduce((v,c)=>v+(c.codePointAt(0)!>65535?4:c.charCodeAt(0)>2047?3:c.charCodeAt(0)>127?2:1),0):0
  if(!Number.isInteger(port)||port<1||port>65535||!bytes||bytes>63||!label.trim()||label.trim()!==label||
    /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(label)||
    !Number.isInteger(duration)||duration<1||duration>300_000||!Number.isInteger(timeout)||timeout<1||timeout>120_000)
    return fail('execution_failed')
  if(opts.signal?.aborted)return fail('cancelled')
  if(!h.available())return fail('unsupported')
  if(!h.foreground()||publishing.has(h))return fail('unavailable')
  let z:Browser
  try { z=h.create() } catch { return fail('unsupported') }
  publishing.add(h)
  let ended=false, published:string|undefined, pending=false, removed=false
  let activeTimer:ReturnType<typeof setTimeout>|undefined, cleanBackground:()=>void=no
  let stopped!: (r:Result<void>)=>void
  const closed=new Promise<Result<void>>(resolve=>{stopped=resolve})
  let opening!: (r:Result<NearbyVisibility>)=>void
  const opened=new Promise<Result<NearbyVisibility>>(resolve=>{opening=resolve})
  let stopWork:Promise<Result<void>>|undefined
  const release=()=>{
    if(removed)return
    removed=true;publishing.delete(h);quiet(()=>z.removeDeviceListeners())
  }
  function withdraw():Promise<Result<void>> {
    if(!published)return closed
    if(removed)return Promise.resolve(success(undefined))
    if(stopWork)return stopWork
    const ownName=published
    let timer:ReturnType<typeof setTimeout>|undefined
    const native=Promise.resolve().then(()=>z.unpublishService(ownName)).then(()=>{
      release();const ok=success(undefined);stopped(ok);return ok
    },()=>{
      // 无系统回执不能声称已撤销。保留租约，调用者可对同一句柄重试。
      const failure=fail('unavailable');stopWork=undefined;stopped(failure);return failure
    })
    const limit=new Promise<Result<void>>(resolve=>{timer=setTimeout(()=>{
      // 调用系统已发起；超时不是已撤销，也不能用同名的第二次操作冒充回执。
      const failure=fail('unavailable');stopped(failure);resolve(failure)
    },5000)})
    stopWork=Promise.race([native,limit]).finally(()=>clearTimeout(timer))
    return stopWork
  }
  function deactivate(reason:Reason):Promise<Result<void>> {
    if(!ended) {
      ended=true;clearTimeout(openTimer);clearTimeout(activeTimer);quiet(cleanBackground)
      opts.signal?.removeEventListener('abort',cancel)
      opening(fail(reason))
    }
    if(published)return withdraw()
    if(!pending){release();stopped(success(undefined))}
    return closed
  }
  const cancel=()=>{void deactivate('cancelled')}
  const openTimer=setTimeout(()=>{void deactivate('unavailable')},timeout)
  try {
    cleanBackground=h.onBackground(cancel)
    opts.signal?.addEventListener('abort',cancel,{once:true})
    if(!h.foreground()||opts.signal?.aborted){cancel();return opened}
    void localPermission(z).then(async permission=>{
      if(ended)return
      if(permission!=='granted'){void deactivate(permission==='denied'?'permission_denied':'unavailable');return}
      if(!h.foreground()||opts.signal?.aborted){cancel();return}
      pending=true
      const result=await z.publishService({...service,name:label,port})
      pending=false
      // 操作系统会在重名时重命名；撤销必须使用其实际回执而非请求名。
      published=result?.name
      if(typeof published!=='string' || published.length===0){
        // 无有效系统标识时无法撤销；不能谎报成功或释放租约让下一次覆盖它。
        published=undefined;pending=true;stopped(fail('unavailable'));void deactivate('unavailable');return
      }
      if(ended){void withdraw();return}
      clearTimeout(openTimer)
      activeTimer=setTimeout(cancel,duration)
      opening(success({label:published,stop:()=>deactivate('cancelled'),closed}))
    }).catch(e=>{
      pending=false;void deactivate(classify(e));if(!published){release();stopped(success(undefined))}
    })
  }catch(e){void deactivate(classify(e))}
  return opened
}
