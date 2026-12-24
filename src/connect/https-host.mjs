// 仅供服务端/实际带 Node HTTPS 的移动宿主。禁止从浏览器、微信和默认 Hermes 主入口静态导入。
import {createServer,request} from 'node:https'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {createHash, randomBytes, X509Certificate} from 'node:crypto'
import {networkInterfaces} from 'node:os'
import {isIP} from 'node:net'
import {open,unlink} from 'node:fs/promises'
import {isAbsolute,join} from 'node:path'

function limitedAddress(ip){
  if(isIP(ip)===4){const [a,b]=ip.split('.').map(Number)
    return a===127||a===10||a===172&&b>=16&&b<=31||a===192&&b===168||a===169&&b===254}
  return isIP(ip)===6&&(ip==='::1'||/^(?:fc|fd)[\da-f]{2}:|^fe[89ab][\da-f]:/i.test(ip))
}
function linkAddress(ip){
  if(isIP(ip)===4){const [a,b]=ip.split('.').map(Number);return a===100&&b>=64&&b<=127}
  return isIP(ip)===6&&/^fd7a:115c:a1e0:/i.test(ip)
}
const isOwnAddress=ip=>{if(ip==='127.0.0.1'||ip==='::1')return true;try{return Object.values(networkInterfaces()).flat().some(x=>x?.address===ip)}catch{return false}}
/** 厂商/业务持有受管隧道。未就绪时零网络访问、绝不消耗入网码；本 SDK 不创建 VPN 或公网中转。 */
export async function selectSindreLinkRoute({getManagedRoute,peer,signal}={}){
  if(typeof getManagedRoute!=='function'||typeof peer!=='string'||!peer.trim()||signal?.aborted)return {ok:false,reason:'unsupported'}
  try{const route=await getManagedRoute(peer,signal)
    if(signal?.aborted)return {ok:false,reason:'cancelled'}
    if(route?.up!==true||route.peer!==peer||!linkAddress(route.localAddress)||!linkAddress(route.peerAddress)||
       route.localAddress===route.peerAddress||!isOwnAddress(route.localAddress))return {ok:false,reason:'unavailable'}
    return {ok:true,value:Object.freeze({localAddress:route.localAddress,peerAddress:route.peerAddress})}
  }catch{return {ok:false,reason:'unavailable'}}
}
function send(res,status,payload){
  if(res.destroyed)return
  const out=payload===undefined?null:Buffer.from(JSON.stringify(payload))
  res.writeHead(status,{'cache-control':'no-store',connection:'close',...(out?{'content-type':'application/json','content-length':out.byteLength}:{'content-length':0})})
  res.end(out)
}
async function jsonOf(req){
  const chunks=[];let n=0
  for await(const chunk of req){n+=chunk.length;if(n>16384)throw Error('metadata exceeds limit');chunks.push(chunk)}
  return n?JSON.parse(Buffer.concat(chunks,n).toString('utf8')):undefined
}

/** 临时文件名由系统随机数产生，永不由对端给出的文件名决定。函数本身不接触文件。 */
export function createNodeFileSink({cacheDirectory,onStored}){
  if(!isAbsolute(cacheDirectory)||typeof onStored!=='function')throw TypeError('需要现有的应用私有缓存绝对目录与文件接收回调。')
  return async function create(item,signal){
    if(signal.aborted)throw Error('cancelled')
    const path=join(cacheDirectory,'sindre-incoming-'+randomBytes(18).toString('hex'))
    const handle=await open(path,'wx',0o600),sum=createHash('sha256');let finished=false,isClosed=false
    async function close(){if(!isClosed){isClosed=true;await handle.close()}}
    async function discard(){try{await close()}finally{if(!finished)await unlink(path).catch(e=>{if(e.code!=='ENOENT')throw e})}}
    return {
      async write(bytes){if(signal.aborted)throw Error('cancelled')
        let offset=0;while(offset<bytes.length){const {bytesWritten}=await handle.write(bytes,offset,bytes.length-offset)
          if(!bytesWritten)throw Error('no progress');offset+=bytesWritten}sum.update(bytes)},
      sha256(){return sum.digest('hex')},
      async commit(){await close();if(signal.aborted)throw Error('cancelled')
        await onStored(Object.freeze({name:item.name,path,size:item.size,integrity:item.sha256?'sha256':'tls_and_size'}));finished=true},
      discard,
    }
  }
}

/** 一次前台、单独所选证书的 LocalSend HTTPS 服务。默认仅回环，须显式选本机私网地址、用户开关及退出清理。 */
export async function startLocalHttpsReceiver(options){
  const {createReceiver,identity,peer,cacheDirectory,onStored,confirm,confirmListen,signal}=options??{}
  const address=options?.address??'127.0.0.1',port=options?.port??0,expires=options?.windowMs??300000
  const link=options?.sindreLink
  if(link){const selected=await selectSindreLinkRoute({getManagedRoute:link.getManagedRoute,peer:link.peer,signal})
    if(!selected.ok||selected.value.localAddress!==address)throw Error('所选 SindreLink 路径不可用。')}
  if(!(link?linkAddress(address):limitedAddress(address))||!isOwnAddress(address)||
    !Number.isInteger(port)||port<0||port>65535||!Number.isSafeInteger(expires)||expires<1000||expires>1800000||
    !identity?.cert||!identity?.key||!peer?.cert||typeof confirm!=='function'||typeof confirmListen!=='function'||
    typeof createReceiver!=='function'||!signal||signal.aborted)throw Error('需要已选本机地址、独立身份、可信对端与前台生命周期。')
  const own=new X509Certificate(identity.cert),other=new X509Certificate(peer.cert)
  if(own.fingerprint256===other.fingerprint256)throw Error('本机与对端证书须独立。')
  if(await confirmListen(Object.freeze({address,port,from:peer.label,fingerprint:other.fingerprint256}))!==true||signal.aborted)throw Error('未开启接收。')
  const openStore=createNodeFileSink({cacheDirectory,onStored})
  let endpoint,closing=false,timer
  const sockets=new Set()
  const server=createServer({
    key:identity.key,cert:identity.cert,ca:peer.cert,minVersion:'TLSv1.2',requestCert:true,rejectUnauthorized:true,
    maxHeaderSize:8192,headersTimeout:10000,requestTimeout:0,keepAliveTimeout:1000,
  },async(req,res)=>{
    const socket=req.socket,peerCertificate=socket.getPeerCertificate().fingerprint256
    if(closing||!endpoint||socket.localAddress!==address||!socket.authorized||peerCertificate!==other.fingerprint256){send(res,403);return}
    const ctl=new AbortController(),drop=()=>{if(!res.writableFinished)ctl.abort()};res.once('close',drop)
    const call={method:req.method,path:req.url,peerCertificate,signal:ctl.signal}
    try{
      if(req.url?.split('?')[0]==='/api/localsend/v2/upload'){
        const allowed=endpoint.prepareUploadBody(call)
        if(allowed.status!==200){send(res,allowed.status);return}
        const length=req.headers['content-length']
        if(length!==undefined&&String(allowed.bytes)!==length){send(res,422);return}
        // request 空闲超时不限制持续有进展的大文件；SDK 逐块施加背压和总量限制。
        req.setTimeout(60000,()=>req.destroy())
        const out=await endpoint.uploadStream(call,req);send(res,out.status,out.json)
      }else{
        req.setTimeout(15000,()=>req.destroy())
        if(req.method==='POST')call.body=await jsonOf(req)
        req.setTimeout(180000,()=>req.destroy()) // 用户审批不能被读元信息的短超时截断。
        const out=await endpoint.handle(call);send(res,out.status,out.json)
      }
    }catch{send(res,400)}finally{res.off('close',drop)}
  })
  server.maxConnections=12
  server.on('connection',s=>{sockets.add(s);s.once('close',()=>sockets.delete(s))})
  const close=()=>{if(closing)return;closing=true;clearTimeout(timer);signal.removeEventListener('abort',close)
    endpoint?.close();server.close();for(const sock of sockets)sock.destroy()}
  try{
    await new Promise((resolve,reject)=>{const fail=e=>{server.off('listening',ready);reject(e)},ready=()=>{server.off('error',fail);resolve()}
      server.once('error',fail);server.once('listening',ready);server.listen(port,address)})
    signal.addEventListener('abort',close,{once:true});if(signal.aborted){close();throw Error('已停止接收。')}
    const actual=server.address().port
    const out=createReceiver({self:{label:identity.label,fingerprint:own.fingerprint256,port:actual},
      from:{label:peer.label,fingerprint:other.fingerprint256},confirm,onFile(){throw Error('本宿主只接收流式临时文件。')},
      randomBytes:n=>new Uint8Array(randomBytes(n)),stream:{open:openStore,maxFileBytes:options.maxFileBytes,maxTotalBytes:options.maxTotalBytes}})
    if(!out.ok)throw Error('接收器配置无效或不可用。')
    endpoint=out.value;timer=setTimeout(close,expires);timer.unref?.()
    return Object.freeze({address,port:actual,fingerprint:own.fingerprint256,close})
  }catch(e){close();throw e}
}

/** 已选择证书和地址的标准 LocalSend 流式发送。选择文件不会读文件；审批完成后才打开 source，且只打开一次。 */
export async function sendLocalHttpsFile({identity,peer,file,confirm,signal,timeoutMs=120000,maxFileBytes=512*1024*1024,sindreLink}={}){
  const cancelled=()=>new Error('操作已停止；若数据已经上网，请核对对方是否收到。')
  let localAddress,host=peer?.address
  if(sindreLink){const r=await selectSindreLinkRoute({getManagedRoute:sindreLink.getManagedRoute,peer:sindreLink.peer,signal})
    if(!r.ok||r.value.peerAddress!==host)throw Error('SindreLink 受管端未就绪，未请求设备。');localAddress=r.value.localAddress}
  const safeName=n=>typeof n==='string'&&n.length>0&&n.length<=120&&n.trim()===n&&!n.endsWith('.')&&!/[\\/:*?"<>|\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(n)&&!/^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(n)
  if(!(sindreLink?linkAddress(host):limitedAddress(host))||!Number.isInteger(peer?.port)||peer.port<1||peer.port>65535||!identity?.cert||!identity?.key||!peer?.cert||
    typeof peer.label!=='string'||!peer.label.trim()||peer.label.length>64||typeof identity.label!=='string'||!identity.label.trim()||identity.label.length>64||
    !safeName(file?.name)||!Number.isSafeInteger(file?.size)||file.size<1||!Number.isSafeInteger(maxFileBytes)||maxFileBytes<1||maxFileBytes>4*1024*1024*1024||
    file.size>maxFileBytes||typeof file.open!=='function'||file.sha256!=null&&!/^[a-f\d]{64}$/i.test(file.sha256)||
    typeof confirm!=='function'||!signal||!Number.isSafeInteger(timeoutMs)||timeoutMs<1000||timeoutMs>1800000)throw Error('请明示选择已核对的设备、端口、源文件与有效限额。')
  if(signal.aborted)throw cancelled()
  const cert=identity.cert,key=identity.key,to=peer.cert,port=peer.port,label=peer.label,alias=identity.label,listenPort=identity.port??53317
  if(!Number.isInteger(listenPort)||listenPort<1||listenPort>65535)throw Error('无效的本机端口。')
  const me=new X509Certificate(cert).fingerprint256,other=new X509Certificate(to).fingerprint256
  if(me===other)throw Error('两端需要独立身份。')
  const name=file.name,size=file.size,sum=file.sha256?.toLowerCase(),open=file.open.bind(file),base='/api/localsend/v2/'
  if(await confirm(Object.freeze({to:label,fingerprint:other,name,size,route:sindreLink?'sindrelink':'local'}))!==true||signal.aborted)return {state:'cancelled',bytes:0}
  const wire=async(path,body,contentType,bytes,ctl)=>{
    const res=await new Promise((resolve,reject)=>{
      // LocalSend 按独立核对的设备证书而非易变的 IP/DNS 名认证，信任根也仅为该证书。
      const r=request({hostname:host,localAddress,port,path:base+path,method:'POST',agent:false,cert,key,ca:to,minVersion:'TLSv1.2',rejectUnauthorized:true,
        checkServerIdentity:(_,presented)=>presented.fingerprint256===other?undefined:Error('对端身份不符。'),signal:ctl,
        headers:{'content-length':bytes,'content-type':contentType,'cache-control':'no-store'}},async response=>{
        try{if(!response.socket.authorized||response.socket.getPeerCertificate().fingerprint256!==other)throw Error('对端未认证。')
          const data=await jsonOf(response);resolve({status:response.statusCode,data})}catch(e){reject(e)}
      })
      r.setTimeout(timeoutMs,()=>r.destroy(Error('等待对端超时。')));r.once('error',reject)
      if(Buffer.isBuffer(body))r.end(body);else pipeline(Readable.from(body),r).catch(reject)
    });return res
  }
  const id='selected-file',info={alias,version:'2.2',deviceType:'mobile',deviceModel:null,port:listenPort,
    fingerprint:me.replaceAll(':',''),protocol:'https',download:false}
  const meta=Buffer.from(JSON.stringify({info,files:{[id]:{id,fileName:name,fileType:'application/octet-stream',size,sha256:sum??null}}}))
  const first=await wire('prepare-upload',meta,'application/json',meta.length,signal)
  if(first.status===204)return {state:'no_transfer_needed',bytes:0}
  if(first.status===403)return {state:'declined',bytes:0}
  const token=first.data?.files?.[id],session=first.data?.sessionId,validId=x=>typeof x==='string'&&/^[a-z\d_.~-]{1,128}$/i.test(x)
  if(first.status!==200||!validId(token)||!validId(session)||Object.keys(first.data.files).length!==1)throw Error('对端未批准这份文件。')
  let sent=0
  try{
    if(signal.aborted)throw cancelled()
    const source=await open(signal);if(typeof source?.[Symbol.asyncIterator]!=='function')throw Error('需要明确选择的分块文件流。')
    const checked=async function*(){for await(const part of source){
      if(signal.aborted)throw cancelled()
      if(!(part instanceof Uint8Array)||!part.length||part.length>1024*1024||sent+part.length>size)throw Error('文件数据与确认的大小不符。')
      sent+=part.length;yield part
    }if(sent!==size)throw Error('源文件在承诺的长度前结束。')}
    const upload=await wire('upload?'+new URLSearchParams({sessionId:session,fileId:id,token}),checked(),'application/octet-stream',size,signal)
    if(![200,204].includes(upload.status)||sent!==size)throw Error('对端没有确认完整文件；不会自动重发。')
    return Object.freeze({state:'received',bytes:size})
  }catch(e){
    // 只向已经核对的原对端尽力撤销本次临时许可，不回滚已交付的文件。
    try{await wire('cancel?'+new URLSearchParams({sessionId:session}),Buffer.alloc(0),'application/octet-stream',0,AbortSignal.timeout(1000))}catch{}
    throw e
  }
}
