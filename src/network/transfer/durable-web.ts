import {createDurableDownload, fetchRanges, ResumeIssue, type Header, type ResumableOptions, type JobStore} from './durable.ts'

function openData(): Promise<IDBDatabase> {
  return new Promise((resolve,reject) => {
    const req = indexedDB.open('sindremobile.download.v1',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('records')
    req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{const db=req.result; db.onversionchange=()=>db.close(); resolve(db)}
  })
}
function createStore(db: IDBDatabase,id: string): JobStore {
  function request<T>(mode: IDBTransactionMode, work: (s:IDBObjectStore)=>IDBRequest<T>): Promise<T> {
    return new Promise((resolve,reject) => {
      const tx = db.transaction('records',mode)
      const req = work(tx.objectStore('records')); let result:T
      req.onsuccess=()=>{result=req.result}
      tx.oncomplete=()=>resolve(result)
      tx.onabort=()=>reject(tx.error ?? Error('transaction aborted'))
      tx.onerror=()=>reject(tx.error ?? Error('transaction failed'))
    })
  }
  const get = (i:number):Promise<unknown> => request('readonly',s=>s.get([id,i]))
  const part = async (i:number) => {
    const value=await get(i)
    if (value!==undefined && !(value instanceof Blob)) throw new ResumeIssue('execution_failed')
    return value as Blob | undefined
  }
  return {
    header:()=>get(-1),
    async init(h:Header){await request('readwrite',s=>s.add(h,[id,-1]))},
    async size(i){return (await part(i))?.size},
    async read(i){const p=await part(i); if(!p) throw new ResumeIssue('execution_failed'); return new Uint8Array(await p.arrayBuffer())},
    async put(i,b){await request('readwrite',s=>s.add(new Blob([new Uint8Array(b)]),[id,i]))},
    async deliver(name,total,parts){
      const blobs:Blob[]=[]
      for await(const piece of parts) blobs.push(new Blob([new Uint8Array(piece)]))
      const blob=new Blob(blobs); if(blob.size!==total) throw new ResumeIssue('execution_failed'); return {name,size:total,blob}
    },
    async clear(){await request('readwrite',s=>s.delete(IDBKeyRange.bound([id,-1],[id,Number.MAX_SAFE_INTEGER])))},
  }
}
/** IndexedDB 块提交是事务；Web Lock 与页面/进程生命周期绑定，避免两页同时写同一任务。 */
export function webDurable(url:string,config:ResumableOptions,fetcher=globalThis.fetch){
  const supported=typeof indexedDB!=='undefined' && typeof navigator!=='undefined' && !!navigator.locks &&
    typeof AbortController!=='undefined' && typeof fetcher==='function'
  return createDurableDownload(url,config,{platform:'H5',fetchRange:supported?fetchRanges(fetcher):undefined,
    withStore: supported? async (id,work)=>navigator.locks.request('sindremobile.download.'+id,{mode:'exclusive',ifAvailable:true},async lock=>{
      if(!lock) throw new ResumeIssue('unavailable')
      const db=await openData()
      try{return await work(createStore(db,id))}finally{db.close()}
    }):undefined})
}
