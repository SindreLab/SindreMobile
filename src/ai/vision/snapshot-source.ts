import type {NativeFrames} from '../native/vision.ts'

type OwnedFile={size:number;exists:boolean;bytes():Promise<Uint8Array>;delete():void|Promise<void>}
const limit=16*1024*1024
/** 只读宿主返回的本地物体；只清理本次快照函数在本应用缓存创建的文件，不碰相册或外部内容。 */
export async function readOwnedCapture(uri:string,cache:string,open:(uri:string)=>OwnedFile,signal:AbortSignal,owned:boolean):Promise<Uint8Array|null>{
  const local=(value:string)=>{const u=new URL(value);if(u.protocol!=='file:'||u.host||u.search||u.hash)throw Error('not a local camera file');return decodeURIComponent(u.pathname).replace(/^\/private\/var\//,'/var/')}
  const path=local(uri),dir=local(cache).replace(/\/+$/,'')+'/'
  if(path.includes('\\')||path.includes('\0')||path.split('/').some(x=>x==='..'||x==='.')||!path.startsWith(dir)||path.length<=dir.length)
    throw Error('not an app camera-cache file')
  const f=open(uri)
  try{
    if(signal.aborted)return null
    if(!f.exists||!Number.isSafeInteger(f.size)||f.size<=0||f.size>limit)throw Error('invalid snapshot size')
    const bytes=await f.bytes()
    if(signal.aborted)return null
    if(!(bytes instanceof Uint8Array)||!bytes.byteLength||bytes.byteLength>limit)throw Error('invalid camera image')
    return bytes
  }finally{if(owned&&f.exists)await f.delete()}
}
interface SnapshotDriver{
  prepare(signal:AbortSignal):Promise<void>
  capture(signal:AbortSignal):Promise<Uint8Array|null>
  hide():void
}
/** 前台低频快照源。一次仅一张，设备慢时自然降频；挂载本身不读摄像头。 */
export function openSnapshotSource(driver:SnapshotDriver,waitMs=333):NativeFrames&{dispose():void}{
  let current:(()=>void)|undefined,disposed=false
  return {async start(receive,failed,signal){
    if(disposed||current||signal.aborted)throw Error('snapshot source unavailable')
    const control=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined,last=0
    const stop=()=>{if(control.signal.aborted)return;control.abort();signal.removeEventListener('abort',stop);if(timer!==undefined)clearTimeout(timer);driver.hide();if(current===stop)current=undefined}
    current=stop;signal.addEventListener('abort',stop,{once:true})
    const tick=async()=>{if(control.signal.aborted)return
      try{const frame=await driver.capture(control.signal)
        if(control.signal.aborted)return
        if(frame){last=Math.max(last+1,Date.now());receive(frame,last)}
        if(!control.signal.aborted)timer=setTimeout(()=>{void tick()},waitMs)
      }catch(e){if(!control.signal.aborted){try{failed(e)}finally{stop()}}}}
    try{await driver.prepare(control.signal);if(control.signal.aborted)return stop;timer=setTimeout(()=>{void tick()},0);return stop}
    catch(e){stop();throw e}
  },dispose(){disposed=true;current?.()}}
}
