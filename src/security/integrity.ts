import type {Result} from '../platform/capability.ts'

/** 本应用已知资源与可信发布清单的比对结果，不是文件来源、签名、设备安全或二进制防篡改证明。 */
export async function checkIntegrity(bytes:Uint8Array,expectedSha256:string,options:{digest?:(bytes:Uint8Array)=>Promise<ArrayBuffer|Uint8Array>;maxBytes?:number}={}):Promise<Result<{matches:boolean;bytes:number}>>{
  const max=options.maxBytes??8*1024*1024
  if(!Number.isSafeInteger(max)||max<=0||max>64*1024*1024||!(bytes instanceof Uint8Array)||bytes.byteLength>max||typeof expectedSha256!=='string'||!/^[a-fA-F0-9]{64}$/.test(expectedSha256))
    return {ok:false,reason:'execution_failed',message:'请提供本应用资源及可信清单里 64 位十六进制 SHA-256。'}
  const digest=options.digest??(globalThis.crypto?.subtle?(value:Uint8Array)=>globalThis.crypto.subtle.digest('SHA-256',new Uint8Array(value)):undefined)
  if(!digest)return {ok:false,reason:'unsupported',message:'当前宿主没有可用的标准 SHA-256。'}
  try{
    const source=bytes.slice(),raw=await digest(source),out=raw instanceof Uint8Array?raw:new Uint8Array(raw)
    if(out.length!==32)throw Error()
    const hex=Array.from(out,v=>v.toString(16).padStart(2,'0')).join('')
    return {ok:true,value:{matches:hex===expectedSha256.toLowerCase(),bytes:source.length}}
  }catch{return {ok:false,reason:'execution_failed',message:'资源完整性核对未完成。'}}
}

export type AttestPlatform='android'|'ios'|'web'|'weapp'|'unknown'
export type EvidenceKind='play-integrity'|'app-attest'
export type DeviceVerdict=Readonly<{policy:'accepted'|'rejected'|'unknown';source:EvidenceKind;checkedAt:string}>
export interface DeviceCheckServer {
  /** 由应用自己的已鉴权后端签发：challenge 绑定本次用途、当前用户、设备、时限；Android 给 URL-safe SHA-256 结果。 */
  challenge(purpose:string,source:EvidenceKind):Promise<{id:string;challenge:string}>
  /** 执行官方服务端验证及一次性票据绑定；不得信任客户端返回的标签。 */
  verify(request:{id:string;purpose:string;source:EvidenceKind;proof:string;keyId?:string}):Promise<{id:string;policy:DeviceVerdict['policy'];checkedAt:string}>
}
export interface ExpoIntegrityHost {
  isSupported?:boolean
  prepareIntegrityTokenProviderAsync?(project:string):Promise<void>
  requestIntegrityCheckAsync?(hash:string):Promise<string>
  generateAssertionAsync?(keyId:string,challenge:string):Promise<string>
}
export type DeviceCheckOptions={platform:AttestPlatform;native?:ExpoIntegrityHost;server?:DeviceCheckServer;cloudProjectNumber?:string;
  /** iOS 的 key 必须已由应用自己的账户服务按 Apple 官方流程注册。库不自行签发、猜测、记录或冒充注册。 */
  registeredKeyId?:()=>Promise<string|undefined>}
const id=(v:unknown)=>typeof v==='string'&&/^[a-zA-Z0-9._:-]{1,160}$/.test(v)
const text=(v:unknown,n:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=n&&!/[\u0000-\u001f\u007f]/.test(v)
/** 不在导入/启动时采集或发送任何信息。示例：await device.checkDevice('download-model',()=>askUser())。 */
export function createDeviceCheck(options:DeviceCheckOptions) {
  const {platform,native,server}=options
  const kind:EvidenceKind=platform==='android'?'play-integrity':'app-attest'
  let prepared:Promise<void>|undefined
  const notSupported=():Result<DeviceVerdict>=>({ok:false,reason:'unsupported',message:'此设备或服务未配置可核验的官方证明；设备状态未知。'})
  async function checkDevice(purpose:string,confirm:(source:EvidenceKind)=>boolean|Promise<boolean>,signal?:AbortSignal):Promise<Result<DeviceVerdict>>{
    if(!id(purpose)||typeof confirm!=='function')return {ok:false,reason:'execution_failed',message:'请提供登记的用途以及用户授权。'}
    if(!server||!native||!['android','ios'].includes(platform))return notSupported()
    if(platform==='ios'&&(!native.isSupported||!native.generateAssertionAsync||!options.registeredKeyId))return notSupported()
    if(platform==='android'&&(!native.prepareIntegrityTokenProviderAsync||!native.requestIntegrityCheckAsync||!/^\d{4,20}$/.test(options.cloudProjectNumber??'')))return notSupported()
    const cancelled=():Result<DeviceVerdict>=>({ok:false,reason:'cancelled',message:'已取消设备证明。'})
    try{
      if(signal?.aborted||await confirm(kind)!==true||signal?.aborted)return cancelled()
      let keyId:string|undefined
      if(platform==='ios'){
        keyId=await options.registeredKeyId!()
        if(!text(keyId,512))return {ok:false,reason:'unavailable',message:'本机应用实例尚未完成官方注册。'}
      }
      if(signal?.aborted)return cancelled()
      const ticket=await server.challenge(purpose,kind)
      if(!ticket||!id(ticket.id)||!text(ticket.challenge,4096))throw Error()
      if(signal?.aborted)return cancelled()
      let proof:string
      if(platform==='android'){
        if(!/^[A-Za-z0-9_-]{43}=?$/.test(ticket.challenge))throw Error()
        if(!prepared)prepared=Promise.resolve(native.prepareIntegrityTokenProviderAsync!(options.cloudProjectNumber!)).catch(e=>{prepared=undefined;throw e})
        await prepared
        if(signal?.aborted)return cancelled()
        try{proof=await native.requestIntegrityCheckAsync!(ticket.challenge)}catch(e){prepared=undefined;throw e}
      }else proof=await native.generateAssertionAsync!(keyId!,ticket.challenge)
      if(!text(proof,65536))throw Error()
      if(signal?.aborted)return cancelled()
      const verdict=await server.verify({id:ticket.id,purpose,source:kind,proof,...(keyId?{keyId}:{})})
      if(signal?.aborted)return cancelled()
      if(!verdict||verdict.id!==ticket.id||!['accepted','rejected','unknown'].includes(verdict.policy)||typeof verdict.checkedAt!=='string'||!/^\d{4}-\d\d-\d\dT.+(?:Z|[+-]\d\d:\d\d)$/.test(verdict.checkedAt)||!Number.isFinite(Date.parse(verdict.checkedAt)))throw Error()
      return {ok:true,value:Object.freeze({policy:verdict.policy,source:kind,checkedAt:verdict.checkedAt})}
    }catch{return {ok:false,reason:'execution_failed',message:'官方证明或服务端核验未完成；未判定设备可信。'}}
  }
  return {checkDevice}
}
