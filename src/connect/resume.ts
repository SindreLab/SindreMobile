/** 仅在本机内存中短期保存某一个已确认联系人的最近一次接收进度。不储存设备名称、地址或文件路径。 */
export type ReceiveCache=Readonly<{
  clear():void
  status():Readonly<{bytes:number;received:boolean;busy:boolean}>
}>
export type ResumeReview=Readonly<{offset:number;received:boolean;generation:number}>
export type ResumeLease={
  bytes:Uint8Array<ArrayBuffer>|undefined
  received:boolean
  pause(bytes:Uint8Array):void
  receivedAll():void
  discard():void
}
type Store={
  peek(key:string):ResumeReview
  start(key:string,review:ResumeReview):ResumeLease|undefined
}
const stores=new WeakMap<ReceiveCache,Store>(),ttl=300000,max=2*1024*1024
/** 为用户明确选定的同一联系人创建一个可跨重新配对使用的缓存。每个缓存仅容纳一个文件，五分钟过期。 */
export function createReceiveCache():ReceiveCache{
  let key='',data:Uint8Array<ArrayBuffer>|undefined,received=false,token:symbol|undefined,generation=0,expires=0
  let timer:ReturnType<typeof setTimeout>|undefined
  const wipe=()=>{data?.fill(0);data=undefined}
  const clear=()=>{if(timer)clearTimeout(timer);timer=undefined;wipe();key='';received=false;token=undefined;expires=0;generation++}
  function expire(){if(expires&&Date.now()>=expires)clear()}
  function arm(){
    if(timer)clearTimeout(timer)
    expires=Date.now()+ttl;timer=setTimeout(clear,ttl)
    if(typeof timer==='object'&&typeof timer.unref==='function')timer.unref()
  }
  const cache:ReceiveCache=Object.freeze({clear,status:()=>{expire();return Object.freeze({bytes:data?.length??0,received,busy:!!token})}})
  function peek(id:string):ResumeReview {expire();return Object.freeze({offset:id===key?(data?.length??0):0,received:id===key&&received,generation})}
  stores.set(cache,{peek,start(id,review){
    expire()
    if(token||generation!==review.generation)return undefined
    const prior=peek(id)
    if(prior.offset!==review.offset||prior.received!==review.received)return undefined
    if(id!==key){clear();key=id}
    const owner=Symbol();token=owner;arm()
    const keep=(bytes:Uint8Array|undefined,done:boolean)=>{
      expire();if(token!==owner)return
      if(bytes&&(!bytes.length||bytes.length>max)){clear();return}
      const next=bytes?new Uint8Array(bytes):undefined;wipe();data=next;received=done;token=undefined;generation++;arm()
    }
    return {bytes:data,received,
      pause:bytes=>keep(bytes,false),receivedAll:()=>keep(undefined,true),discard:()=>{if(token===owner)clear()}}
  }})
  return cache
}
export function receiveStore(cache:ReceiveCache|undefined){return cache?stores.get(cache):undefined}
