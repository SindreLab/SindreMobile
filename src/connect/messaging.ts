import { receiveStore, type ReceiveCache, type ResumeLease } from './resume.ts'
import { attachRoomPort, detachRoomPort } from './room.ts'
import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'

type FileMeta = Readonly<{ name: string; size: number; resumeBytes?:number; previouslyReceived?:boolean }>
export type ChatFile = Readonly<{ name: string; bytes: Uint8Array }>
export type ChatHandlers = {
  /** 不提供即不接收；本函数返回成功后才向对端确认送达。 */
  onText?: (text: string) => void | Promise<void>
  /** 需要真实的本次接收确认；不提供不会接收文件。 */
  acceptFile?: (file: FileMeta) => boolean | Promise<boolean>
  onFile?: (file: ChatFile) => void | Promise<void>
  /** 只给已通过独立渠道确认是同一个联系人的会话复用。默认不缓存文件。 */
  receiveCache?:ReceiveCache
  onClose?: () => void
}
export type ChatSendOptions = { signal?: AbortSignal }
export type ChatFileOptions = ChatSendOptions & { confirm: (file: FileMeta) => boolean | Promise<boolean>; onProgress?: (sent: number, total: number) => void; resume?:boolean; onResume?:(info:Readonly<{offset:number;total:number;alreadyReceived:boolean}>)=>void }
export type NearbyChat = {
  sendText(text: string, options?: ChatSendOptions): Promise<Result<void>>
  sendFile(file: ChatFile, options: ChatFileOptions): Promise<Result<void>>
  close(): void
}
const limit = 2 * 1024 * 1024, chunk = 16 * 1024
const safeName = (s: unknown): s is string => typeof s === 'string' && s.length > 0 && s.length <= 160 &&
  s !== '.' && s !== '..' && s.trim() === s && !/[\\/\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(s)
export const validChatFile = (file:ChatFile) => safeName(file?.name) && file?.bytes instanceof Uint8Array &&
  file.bytes.byteLength>0 && file.bytes.byteLength<=limit
const validText = (s: unknown): s is string => typeof s === 'string' && s.trim().length > 0 && s.length <= 4096
/** 仅注入宿主标准 SHA-256 实现。SDK 不实现摘要算法，不修改全局 crypto。 */
export type ChatDigest = (bytes: Uint8Array<ArrayBuffer>) => Promise<ArrayBuffer>
export function webDigest(): ChatDigest | undefined {
  const subtle=globalThis.crypto?.subtle
  return typeof subtle?.digest === 'function' ? bytes=>subtle.digest('SHA-256',bytes) : undefined
}
export async function digestBytes(digest: ChatDigest, bytes: Uint8Array<ArrayBuffer>) {
  const result=new Uint8Array(await digest(bytes))
  if(result.byteLength!==32)throw new Error('无效的 SHA-256 摘要')
  return result
}
const hash = async (digest: ChatDigest, data: Uint8Array<ArrayBuffer>) =>
  Array.from(await digestBytes(digest,data), n => n.toString(16).padStart(2,'0')).join('')
class ChatFault extends Error { readonly reason: Reason; constructor(reason: Reason){ super(reason);this.reason=reason } }
const reasons: Record<Reason,string> = { unsupported:'此端未接入对应消息能力。', permission_denied:'本次接收或发送未获确认。',
  unavailable:'连接已断开、超时，或有其他操作正在进行。', execution_failed:'收发未确认完成。', cancelled:'本次传输已取消。' }

/** 仅供已由双方独立确认的有序、可靠通道调用；发现出来的设备不进入这里。 */
export function messageSession(dc: RTCDataChannel, role: 'a'|'b', handlers: ChatHandlers, disconnect: () => void, digest=webDigest()): NearbyChat {
  let closed = false, txBusy = false, localChoice = false, rxBusy = false, seq = 0, lastId = 0
  const cache=receiveStore(handlers.receiveCache)
  let rx: { lease?:ResumeLease;delivering:boolean;id: string; bytes: Uint8Array<ArrayBuffer>; used: number; name: string; digest: string; verifying: boolean; timer: ReturnType<typeof setTimeout> } | undefined
  let cancelChoice: ((reason:Reason)=>void) | undefined
  const rooms=new Map<string,(text:string)=>Promise<void>>()
  let pending: { id: string; resolve: (kind: string,ack:Record<string,unknown>)=>void; reject: (e: ChatFault)=>void } | undefined
  // 仅限一个对端、一收一发；没有文件系统访问、公开监听或静默重发。
  const frame = (t: string, id: string, extra: Record<string,unknown> = {}) => dc.send(JSON.stringify({ t, id, ...extra }))
  function dropRx(pause=false) {
    if(rx){clearTimeout(rx.timer)
      if(pause&&!rx.delivering){if(rx.used&&rx.used<rx.bytes.length)rx.lease?.pause(rx.bytes.subarray(0,rx.used));else rx.lease?.discard()}
    }
    rx=undefined;rxBusy=false
  }
  function close() {
    if(closed)return
    closed=true;detachRoomPort(peer);rooms.clear();dropRx(true);cancelChoice?.('unavailable');pending?.reject(new ChatFault('unavailable'));pending=undefined
    dc.removeEventListener('message', got);dc.removeEventListener('close', close);dc.removeEventListener('error', close)
    try {disconnect()} finally {try { handlers.onClose?.() } catch { /* 应用回调不阻塞清理 */ }}
  }
  async function receive(data: unknown) {
    if(closed)return
    if(data instanceof ArrayBuffer) {
      const current=rx
      if(!current||current.verifying||data.byteLength!==Math.min(chunk,current.bytes.length-current.used)){close();return}
      current.bytes.set(new Uint8Array(data),current.used);current.used+=data.byteLength
      if(current.used<current.bytes.length){ frame('next',current.id);return }
      current.verifying=true
      try {
        if(!digest || await hash(digest,current.bytes)!==current.digest || !handlers.onFile)throw new Error('invalid')
        if(closed||rx!==current)return
        current.delivering=true
        await handlers.onFile(Object.freeze({name:current.name,bytes:current.bytes}))
        current.lease?.receivedAll()
        if(!closed&&rx===current)frame('done',current.id)
      } catch {current.lease?.discard();if(!closed&&rx===current)frame('reject',current.id)}
      finally {if(rx===current)dropRx()}
      return
    }
    if(typeof data!=='string'||data.length>26000){close();return}
    const x=JSON.parse(data)
    if(!x||typeof x!=='object'||typeof x.id!=='string'||!(/^[ab][1-9][0-9]{0,8}$/).test(x.id)){close();return}
    if(x.id[0]===role) {
      if(!['done','reject','next','ready'].includes(x.t)||!pending||pending.id!==x.id){close();return}
      pending.resolve(x.t,x);return
    }
    const order=Number(x.id.slice(1))
    if(!['text','room','file'].includes(x.t)||order!==lastId+1||rxBusy){close();return}
    lastId=order;rxBusy=true
    if(x.t==='text'||x.t==='room') {
      try {
        const receive=x.t==='text'?handlers.onText:(typeof x.room==='string'&&x.room.length<=1024?rooms.get(x.room):undefined)
        if(!validText(x.text)||!receive)throw new Error('unsupported')
        await receive(x.text)
        if(!closed)frame('done',x.id)
      } catch {if(!closed)frame('reject',x.id)} finally {rxBusy=false}
      return
    }
    try {
      if(!safeName(x.name)||!Number.isSafeInteger(x.size)||x.size<1||x.size>limit||typeof x.hash!=='string'||
        !/^[0-9a-f]{64}$/.test(x.hash)||!digest||!handlers.acceptFile||!handlers.onFile) {
        if(!closed)frame('reject',x.id);rxBusy=false;return
      }
      const store=x.resume===1?cache:undefined,key=JSON.stringify([x.name,x.size,x.hash]),review=store?.peek(key)
      const meta=review?{name:x.name,size:x.size,resumeBytes:review.received?x.size:review.offset,previouslyReceived:review.received}:{name:x.name,size:x.size}
      if(await handlers.acceptFile(Object.freeze(meta))!==true){if(!closed)frame('reject',x.id);rxBusy=false;return}
      if(closed)return
      const lease=review?store!.start(key,review):undefined
      if(review&&!lease){frame('reject',x.id);rxBusy=false;return}
      if(lease?.received){lease.receivedAll();frame('ready',x.id,{offset:x.size,received:true});rxBusy=false;return}
      const bytes=new Uint8Array(x.size),used=lease?.bytes?.length??0
      if(used&&lease?.bytes)bytes.set(lease.bytes)
      rx={id:x.id,bytes,used,lease,delivering:false,name:x.name,digest:x.hash,verifying:false,timer:setTimeout(close,120000)}
      frame('ready',x.id,used?{offset:used}:{})
    } catch {rx?.lease?.discard();if(!closed)frame('reject',x.id);dropRx()}
  }
  const got=(e: MessageEvent) => {void receive(e.data).catch(close)}
  dc.binaryType='arraybuffer'
  dc.addEventListener('message',got);dc.addEventListener('close',close);dc.addEventListener('error',close)
  async function send(which:string, signal:AbortSignal|undefined, work:(id:string)=>Promise<void>):Promise<Result<void>> {
    const fail=(reason:Reason)=>capabilityFailure<void>('nearby.'+which,'peer',reason,reasons[reason])
    if(closed||txBusy||localChoice||dc.readyState!=='open')return fail('unavailable')
    if(signal?.aborted)return fail('cancelled')
    txBusy=true
    const abort=()=>{pending?.reject(new ChatFault('cancelled'));close()}
    signal?.addEventListener('abort',abort,{once:true})
    try { await work(role+String(++seq));return {ok:true,value:undefined} }
    catch(e) {const reason=signal?.aborted?'cancelled':e instanceof ChatFault?e.reason:'execution_failed'
      // 序列号已经分配；若本地在首帧前失败或结果未知，不允许下一条越过缺口。
      if(reason!=='permission_denied')close()
      return fail(reason)}
    finally {signal?.removeEventListener('abort',abort);txBusy=false}
  }
  function exchange(id: string, expected: string, write:()=>void, inspect?:(ack:Record<string,unknown>)=>void) {
    if(closed)return Promise.reject(new ChatFault('unavailable'))
    return new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>{end(new ChatFault('unavailable'));close()},60000)
      function end(e?:ChatFault){clearTimeout(timer);pending=undefined;if(e)reject(e);else resolve()}
      pending={id,resolve:(kind,ack)=>{
        if(kind!==expected){end(new ChatFault(kind==='reject'?'permission_denied':'execution_failed'));return}
        try{inspect?.(ack);end()}catch{end(new ChatFault('execution_failed'))}
      },reject:end}
      try{write()}catch{end(new ChatFault('unavailable'))}
    })
  }
  const peer:NearbyChat = {
    async sendText(text, options={}) {
      if(!validText(text))return capabilityFailure('nearby.sendText','peer','execution_failed','文字须为 1 至 4096 个字符。')
      return send('sendText',options.signal,id=>exchange(id,'done',()=>frame('text',id,{text})))
    },
    async sendFile(file,options) {
      const size=file?.bytes?.byteLength??0
      if(!digest)return capabilityFailure('nearby.sendFile','peer','unsupported','本端缺少可用的文件摘要接口。')
      if(!validChatFile(file))
        return capabilityFailure('nearby.sendFile','peer','execution_failed','请选择不带路径的 1 字节至 2 MiB 文件。')
      if(closed||txBusy||localChoice)return capabilityFailure('nearby.sendFile','peer','unavailable',reasons.unavailable)
      if(!options?.confirm||options.signal?.aborted)return capabilityFailure('nearby.sendFile','peer','cancelled',reasons.cancelled)
      const name=file.name,bytes=new Uint8Array(file.bytes)
      // 先发起用户确认。否决并不会消耗消息序号、读取其它文件或发送元数据。
      localChoice=true
      let timer:ReturnType<typeof setTimeout>|undefined
      const stopped=new Promise<never>((_,reject)=>{cancelChoice=reason=>reject(new ChatFault(reason))})
      const stop=()=>cancelChoice?.('cancelled')
      options.signal?.addEventListener('abort',stop,{once:true})
      try {
        timer=setTimeout(()=>cancelChoice?.('unavailable'),60000)
        const accepted=await Promise.race([stopped,Promise.resolve().then(()=>options.confirm(Object.freeze({name,size})))])
        if(accepted!==true)return capabilityFailure('nearby.sendFile','peer','cancelled',reasons.cancelled)
      }catch(error){const reason=error instanceof ChatFault?error.reason:'execution_failed'
        return capabilityFailure('nearby.sendFile','peer',reason,reasons[reason])}
      finally{clearTimeout(timer);options.signal?.removeEventListener('abort',stop);cancelChoice=undefined;localChoice=false}
      return send('sendFile',options.signal,async(id)=>{
        const checksum=await hash(digest,bytes)
        const resumable=options.resume!==false
        let offset=0,already=false
        await exchange(id,'ready',()=>frame('file',id,{name,size,hash:checksum,...(resumable?{resume:1}:{})}),ack=>{
          const start=ack.offset===undefined?0:ack.offset,done=ack.received===true
          if((ack.received!==undefined&&typeof ack.received!=='boolean')||typeof start!=='number'||!Number.isSafeInteger(start)||start<0||start>size||(!resumable&&(done||start!==0))||
            (done?start!==size:(start===size||start%chunk!==0)))throw new ChatFault('execution_failed')
          offset=start;already=done
        })
        if(offset){
          try{options.onResume?.(Object.freeze({offset,total:size,alreadyReceived:already}));options.onProgress?.(offset,size)}catch{/* UI 不能引发重发 */}
        }
        if(already)return
        for(let i=offset;i<size;i+=chunk){
          const end=Math.min(i+chunk,size)
          await exchange(id,end===size?'done':'next',()=>dc.send(bytes.slice(i,end).buffer))
          try{options.onProgress?.(end,size)}catch{/* 展示回调不能导致重发 */}
        }
      })
    },
    close,
  }
  attachRoomPort(peer,{
    bind(key,receive){
      if(closed||rooms.has(key)||rooms.size>=4)return undefined
      rooms.set(key,receive);return ()=>{if(rooms.get(key)===receive)rooms.delete(key)}
    },
    send:(room,text,options)=>send('roomText',options.signal,id=>exchange(id,'done',()=>frame('room',id,{room,text}))),
  })
  return peer
}
