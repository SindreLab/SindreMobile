import {capabilityFailure,type Result} from '../platform/capability.ts'
type Value=string|number|null|Uint8Array
export interface DatabaseDriver {
  getAllAsync<T>(sql:string,params:Value[]):Promise<T[]>
  runAsync(sql:string,params:Value[]):Promise<{changes:number;lastInsertRowId:number}>
  closeAsync():Promise<void>
}
/** 复用官方 Expo SQLite 或宿主已选的 SQLite/WASM；没有宿主时不拿内存伪装数据库。 */
export function createDB(){
 let driver:DatabaseDriver|undefined
 function bind(connection?:DatabaseDriver){driver=connection}
 async function run<T>(op:string,sql:string,params:Value[],call:(driver:DatabaseDriver)=>Promise<T>):Promise<Result<T>>{
    if(!driver)return capabilityFailure('db.'+op,'LOCAL','unsupported','请在应用入口绑定受支持的本地 SQLite 实例。')
    if(typeof sql!=='string'||!sql.trim()||!Array.isArray(params)||params.some(v=>v!==null&&typeof v!=='string'&&!(v instanceof Uint8Array)&&(typeof v!=='number'||!Number.isFinite(v))))return capabilityFailure('db.'+op,'LOCAL','unavailable','请传入语句与绑定参数。')
    try{return{ok:true,value:await call(driver)}}catch{return capabilityFailure('db.'+op,'LOCAL','execution_failed','数据库执行失败。')}
 }
 return {bind,
   query:<T extends Record<string,unknown>=Record<string,unknown>>(sql:string,params:Value[]=[])=>run<T[]>('query',sql,params,d=>d.getAllAsync<T>(sql,params)),
   execute:(sql:string,params:Value[]=[])=>run('execute',sql,params,d=>d.runAsync(sql,params)),
   async close():Promise<Result<void>>{const d=driver;driver=undefined;try{await d?.closeAsync();return{ok:true,value:undefined}}catch{return capabilityFailure('db.close','LOCAL','execution_failed','数据库关闭失败。')}}
 }
}
export const db=createDB()
