import { chatDigest } from './chat.ts'
import { digestBytes } from './messaging.ts'
import { boundedLabel, validFile } from './transfer.ts'
import { capabilityFailure, type Result } from '../platform/capability.ts'

type Identity=Readonly<{label:string;fingerprint:string}>
export type LocalReceiveItem=Readonly<{id:string;name:string;size:number;mime:string;sha256?:string}>
export type LocalReceiveReview=Readonly<{from:string;files:readonly LocalReceiveItem[]}>
/** 应用私有临时文件。digest 必须来自已写字节的宿主标准 SHA-256；提交前不向业务或用户公布。 */
export type LocalStreamSink={write:(part:Uint8Array)=>void|Promise<void>;sha256:()=>string|Promise<string>;
  commit:()=>void|Promise<void>;discard:()=>void|Promise<void>}
export type LocalStoredResult={size:number;sha256:string;commit:()=>void|Promise<void>;discard:()=>void|Promise<void>}
export type LocalStoreFile=(item:LocalReceiveItem,signal:AbortSignal,progress:(written:number)=>void)=>Promise<LocalStoredResult>
export type LocalStreamLimits={maxFileBytes?:number;maxTotalBytes?:number}
export type LocalStreamOptions=LocalStreamLimits&{open:(item:LocalReceiveItem,signal:AbortSignal)=>LocalStreamSink|Promise<LocalStreamSink>}
export type LocalReceiveOptions={
  self:Identity&{port:number};from:Identity
  /** 仅在用户看到该联系人、文件名与大小后返回同意，数组表示只收用户选择的项。 */
  confirm:(offer:LocalReceiveReview,signal:AbortSignal)=>boolean|readonly string[]|Promise<boolean|readonly string[]>
  /** 收到完整且匹配的内容后交付；回调被确认成功之前不返回 HTTP 200。由应用决定保存位置。 */
  onFile:(file:Readonly<{item:LocalReceiveItem;bytes:Uint8Array;integrity:'sha256'|'tls_and_size'}>)=>void|Promise<void>
  /** 逐块交给系统文件宿主，仅确认后创建暂存。 */
  stream?:LocalStreamOptions
  /** 原生宿主能直接将网络流写入私有临时文件；所有授权仍在本状态机，文件不会载入 JS。 */
  platformStorage?:LocalStreamLimits
  /** 后端或原生宿主提供的系统安全随机字节；不降级为 Math.random。 */
  randomBytes?:(size:number)=>Uint8Array
  ttlMs?:number
}
export type LocalReceiveRequest=Readonly<{method:'GET'|'POST';path:string;
  /** 由 TLS 套接字提供已核对的客户端证书指纹；不得使用 HTTP 头、请求 JSON 或设备别名填充。 */
  peerCertificate:string;body?:unknown;signal?:AbortSignal}>
export type LocalReceiveResponse=Readonly<{status:number;json?:unknown}>
type Pending={controller:AbortController;generation:number}
type Authorized={item:LocalReceiveItem;token:string;busy:boolean}
const base='/api/localsend/v2/',perFile=2*1024*1024,maxTotal=16*1024*1024
const reply=(status:number,json?:unknown):LocalReceiveResponse=>json===undefined?{status}:{status,json}
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)
const idOk=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z0-9_.~-]{1,128}$/.test(x)
const cert=(x:unknown)=>typeof x==='string'&&(/^[a-f\d]{64}$/i.test(x)||/^(?:[a-f\d]{2}:){31}[a-f\d]{2}$/i.test(x))?x.replace(/:/g,'').toUpperCase():''
const hashHex=(b:Uint8Array)=>Array.from(b,c=>c.toString(16).padStart(2,'0')).join('')
const readId=(x:unknown):Identity|undefined=>object(x)&&boundedLabel(x.label,64)&&cert(x.fingerprint)?
  Object.freeze({label:x.label,fingerprint:cert(x.fingerprint)}):undefined
function metadata(raw:unknown,fileLimit:number,batchLimit:number):LocalReceiveItem[]|undefined{
  if(!object(raw)||!object(raw.info)||raw.info.protocol!=='https'||typeof raw.info.version!=='string'||!/^2\.\d{1,2}$/.test(raw.info.version)||!object(raw.files))return
  const entries=Object.entries(raw.files);if(!entries.length||entries.length>16)return
  let n=0;const items:LocalReceiveItem[]=[]
  for(const [id,file] of entries){
    if(!idOk(id)||!object(file)||file.id!==id||!validFile(file.fileName)||typeof file.size!=='number'||!Number.isSafeInteger(file.size)||file.size<1||file.size>fileLimit||
      typeof file.fileType!=='string'||file.fileType.length>120||!/^[a-z\d!#$&^_.+-]+\/[a-z\d!#$&^_.+-]+$/i.test(file.fileType))return
    const sum=file.sha256;if(sum!=null&&(typeof sum!=='string'||!(/^[\da-f]{64}$/i).test(sum)))return
    n+=file.size;if(n>batchLimit)return
    items.push(Object.freeze({id,name:file.fileName,size:file.size,mime:file.fileType,...(typeof sum==='string'?{sha256:sum.toLowerCase()}:{})}))
  }
  return items
}
function routeOf(path:string){
  if(typeof path!=='string'||!path.startsWith(base)||path.length>600||/#|[\\\r\n]/.test(path))return
  try{const u=new URL(path,'https://127.0.0.1');if(u.pathname!==path.split('?')[0])return
    return {name:u.pathname.slice(base.length),query:u.searchParams}
  }catch{return}
}

export interface LocalReceiveEndpoint{
  prepareUploadBody(request:Pick<LocalReceiveRequest,'method'|'path'|'peerCertificate'>):Readonly<{status:number;bytes?:number}>
  /** 仅显式安装临时文件宿主时可用。按背压逐块写入，完整校验并关闭文件后才返回成功。 */
  uploadStream(request:Pick<LocalReceiveRequest,'method'|'path'|'peerCertificate'|'signal'>,parts:AsyncIterable<Uint8Array>):Promise<LocalReceiveResponse>
  uploadToStorage(request:Pick<LocalReceiveRequest,'method'|'path'|'peerCertificate'|'signal'>,store:LocalStoreFile):Promise<LocalReceiveResponse>
  handle(request:LocalReceiveRequest):Promise<LocalReceiveResponse>
  close():void
}

/** LocalSend v2.2 单一所选对端的接收端。只处理已认证 HTTPS 请求，不建立网络服务、猜测设备或自动接收。 */
export function createLocalReceiver(options:LocalReceiveOptions):Result<LocalReceiveEndpoint>{
  const self=readId(options?.self),from=readId(options?.from),ttl=options?.ttlMs??120000
  const streaming=options?.stream,limits=options?.platformStorage??streaming,streamMax=limits?.maxFileBytes??(512*1024*1024),streamTotal=limits?.maxTotalBytes??(1024*1024*1024)
  const error=(why:'unsupported'|'execution_failed')=>capabilityFailure<LocalReceiveEndpoint>('localTransfer.receive','peer',why,
    why==='unsupported'?'此宿主缺少系统级安全随机源或文件摘要实现。':'请选择已核对证书的接收/发送设备和本次接收处理。')
  if(!self||!from||self.fingerprint===from.fingerprint||!Number.isInteger(options.self.port)||options.self.port<1||options.self.port>65535||
    typeof options.confirm!=='function'||typeof options.onFile!=='function'||!Number.isInteger(ttl)||ttl<1||ttl>300000)return error('execution_failed')
  if(streaming&&typeof streaming.open!=='function')return error('execution_failed')
  if(limits&&(!Number.isSafeInteger(streamMax)||streamMax<1||streamMax>4*1024*1024*1024||
    !Number.isSafeInteger(streamTotal)||streamTotal<streamMax||streamTotal>8*1024*1024*1024))return error('execution_failed')
  const secure=globalThis.crypto
  const random=options.randomBytes??(typeof secure?.getRandomValues==='function'?(n:number)=>secure.getRandomValues(new Uint8Array(n)):undefined)
  const digest=chatDigest();if(!random||!digest&&!limits||typeof AbortController!=='function')return error('unsupported')
  const fileDigest=digest,confirm=options.confirm,deliver=options.onFile,peer=from.fingerprint,port=options.self.port
  const info=Object.freeze({alias:self.label,version:'2.2',deviceModel:null,deviceType:'mobile',fingerprint:self.fingerprint,port,protocol:'https',download:false})
  let closed=false,generation=0,pending:Pending|undefined,timer:ReturnType<typeof setTimeout>|undefined
  let session='',expires=0;const allowed=new Map<string,Authorized>(),writers=new Set<AbortController>()
  function clear(){generation++;if(timer)clearTimeout(timer);timer=undefined;const current=pending;pending=undefined
    current?.controller.abort();for(const writer of writers)writer.abort();writers.clear();allowed.clear();session='';expires=0}
  function expire(){if(expires&&Date.now()>=expires)clear()}
  function arm(){if(timer)clearTimeout(timer);expires=Date.now()+ttl;timer=setTimeout(clear,ttl)
    if(typeof timer==='object'&&typeof timer.unref==='function')timer.unref()}
  function makeToken(){const bytes=random!(24);if(!(bytes instanceof Uint8Array)||bytes.length!==24)throw Error('invalid random source');return hashHex(bytes)}
  const authorized=(p:string)=>!closed&&cert(p)===peer
  function findUpload(q:URLSearchParams):Authorized|undefined{
    if(q.size!==3||!['sessionId','fileId','token'].every(key=>q.getAll(key).length===1)||!session||q.get('sessionId')!==session)return
    const slot=allowed.get(q.get('fileId')??'');return slot&&q.get('token')===slot.token?slot:undefined
  }
  function preflight(req:Pick<LocalReceiveRequest,'method'|'path'|'peerCertificate'>){
    expire();if(!authorized(req?.peerCertificate))return {status:403}
    const route=routeOf(req.path)
    if(req.method!=='POST'||route?.name!=='upload')return {status:400}
    const slot=findUpload(route.query)
    return !slot?{status:403}:slot.busy?{status:409}:{status:200,bytes:slot.item.size}
  }
  async function handle(req:LocalReceiveRequest):Promise<LocalReceiveResponse>{
    expire()
    if(!authorized(req?.peerCertificate))return reply(403)
    if(req.signal?.aborted)return reply(409)
    const route=routeOf(req.path);if(!route)return reply(400)
    const {name,query}=route
    if(req.method==='GET'&&name==='info'&&!query.size)return reply(200,info)
    if(req.method!=='POST')return reply(405)
    if(name==='register'&&!query.size){
      if(!object(req.body)||req.body.protocol!=='https')return reply(400)
      return cert(req.body.fingerprint)===peer?reply(200,info):reply(403)
    }
    if(name==='cancel'){
      if(query.size!==1||query.getAll('sessionId').length!==1||!session||query.get('sessionId')!==session)return reply(403)
      clear();return reply(200)
    }
    if(name==='prepare-upload'){
      if(query.size)return reply(400)
      if(session||pending)return reply(409)
      if(!object(req.body)||!object(req.body.info))return reply(400)
      if(cert(req.body.info.fingerprint)!==peer)return reply(403)
      const items=metadata(req.body,limits?streamMax:perFile,limits?streamTotal:maxTotal);if(!items)return reply(400)
      const controller=new AbortController(),current:Pending={controller,generation}
      pending=current;arm()
      const abort=()=>{if(pending===current)clear()}
      req.signal?.addEventListener('abort',abort,{once:true})
      if(req.signal?.aborted)abort()
      type Choice=boolean|readonly string[]
      let wake!:()=>void;const stopped=new Promise<Choice>(resolve=>{wake=()=>resolve(false)})
      controller.signal.addEventListener('abort',wake,{once:true});if(controller.signal.aborted)wake()
      try{
        const chosen=await Promise.race([stopped,Promise.resolve().then(()=>controller.signal.aborted?false:
          confirm(Object.freeze({from:from!.label,files:Object.freeze(items)}),controller.signal))])
        if(closed||generation!==current.generation||pending!==current)return reply(409)
        if(chosen===false){clear();return reply(403)}
        const ids:readonly string[]=chosen===true?items.map(f=>f.id):chosen
        if(!Array.isArray(ids)||ids.length>items.length||new Set(ids).size!==ids.length||ids.some(id=>!items.some(f=>f.id===id))){clear();return reply(400)}
        if(!ids.length){clear();return reply(204)}
        const sid=makeToken(),entry:Record<string,string>=Object.create(null),unique=new Set([sid])
        for(const item of items){if(!ids.includes(item.id))continue
          const token=makeToken();if(unique.has(token))throw Error('nonunique token');unique.add(token)
          entry[item.id]=token;allowed.set(item.id,{token,item,busy:false})
        }
        session=sid;pending=undefined;arm();return reply(200,{sessionId:sid,files:entry})
      }catch{if(pending===current)clear();return reply(500)}
      finally{controller.signal.removeEventListener('abort',wake);req.signal?.removeEventListener('abort',abort)}
    }
    if(name!=='upload')return reply(404)
    const pre=preflight(req);if(pre.status!==200)return reply(pre.status)
    const slot=findUpload(query)!,body=req.body
    if(slot.item.size>perFile)return reply(413) // 大文件只许走流式入口。
    if(!(body instanceof Uint8Array)||body.byteLength!==slot.item.size)return reply(422)
    slot.busy=true;const gen=generation,bytes=new Uint8Array(body),item=slot.item
    const active=()=>{expire();return gen===generation&&!closed&&!req.signal?.aborted}
    try{
      if(item.sha256&&!fileDigest)return reply(415)
      if(item.sha256&&fileDigest&&hashHex(await digestBytes(fileDigest,bytes))!==item.sha256)return reply(422)
      if(!active())return reply(409)
      await deliver(Object.freeze({item,bytes,integrity:item.sha256?'sha256':'tls_and_size'}))
      if(!active())return reply(409) // 回调可能已经保存；不做有歧义的自动重试。
      return reply(200)
    }catch{return reply(500)}
    finally{if(gen===generation){allowed.delete(item.id);if(!allowed.size)clear()}}
  }
  async function withUpload(req:Pick<LocalReceiveRequest,'method'|'path'|'peerCertificate'|'signal'>,
      run:(item:LocalReceiveItem,signal:AbortSignal,active:()=>boolean)=>Promise<number>){
    const pre=preflight(req);if(pre.status!==200)return reply(pre.status)
    if(req.signal?.aborted)return reply(409)
    const slot=findUpload(routeOf(req.path)!.query)!,item=slot.item,gen=generation,ctl=new AbortController()
    slot.busy=true;writers.add(ctl)
    const stop=()=>ctl.abort();req.signal?.addEventListener('abort',stop,{once:true})
    function active(){expire();return !closed&&gen===generation&&!ctl.signal.aborted}
    try{return reply(active()?await run(item,ctl.signal,active):409)}
    catch{return reply(active()?500:409)}
    finally{req.signal?.removeEventListener('abort',stop);writers.delete(ctl);ctl.abort()
      if(gen===generation){allowed.delete(item.id);if(!allowed.size)clear()}}
  }
  async function uploadStream(req:Pick<LocalReceiveRequest,'method'|'path'|'peerCertificate'|'signal'>,parts:AsyncIterable<Uint8Array>){
    if(!streaming||typeof parts?.[Symbol.asyncIterator]!=='function')return reply(415)
    return withUpload(req,async(item,signal,active)=>{
      let sink:LocalStreamSink|undefined,n=0,committed=false
      try{
        sink=await streaming.open(item,signal)
        if(!sink||typeof sink.write!=='function'||typeof sink.sha256!=='function'||typeof sink.commit!=='function'||typeof sink.discard!=='function')return 500
        for await(const part of parts){
          if(!active())return 409
          if(!(part instanceof Uint8Array)||!part.length||part.length>1024*1024||n+part.length>item.size)return 422
          await sink.write(part);n+=part.length
          if(!active())return 409
          arm()
        }
        if(!active())return 409
        if(n!==item.size)return 422
        if(item.sha256){const sum=await sink.sha256();if(typeof sum!=='string'||sum.toLowerCase()!==item.sha256)return 422}
        if(!active())return 409
        await sink.commit();committed=true
        return active()?200:409
      }finally{if(sink&&!committed)try{await sink.discard()}catch{/* 宿主清理未公布暂存。 */}}
    })
  }
  async function uploadToStorage(req:Pick<LocalReceiveRequest,'method'|'path'|'peerCertificate'|'signal'>,store:LocalStoreFile){
    if(!options.platformStorage||typeof store!=='function')return reply(415)
    return withUpload(req,async(item,signal,active)=>{
      let file:LocalStoredResult|undefined,committed=false,previous=0
      try{
        file=await store(item,signal,written=>{
          if(active()&&Number.isSafeInteger(written)&&written>previous&&written<=item.size){previous=written;arm()}
        })
        if(!active())return 409
        if(!file||typeof file.commit!=='function'||typeof file.discard!=='function'||file.size!==item.size||
          typeof file.sha256!=='string'||!/^[a-f0-9]{64}$/i.test(file.sha256)||item.sha256&&file.sha256.toLowerCase()!==item.sha256)return 422
        await file.commit();committed=true;return active()?200:409
      }finally{if(file&&!committed)try{await file.discard()}catch{/* 宿主清理未公布暂存。 */}}
    })
  }
  return {ok:true,value:Object.freeze({prepareUploadBody:preflight,handle,uploadStream,uploadToStorage,close(){closed=true;clear()}})}
}
