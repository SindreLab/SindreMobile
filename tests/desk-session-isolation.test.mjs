/** 只替换 HTTP 传输以精确控制返回顺序；加载实际模板适配器，公开端到端服务另有 TLS 试验。 */
import assert from 'node:assert/strict'
import test, {after} from 'node:test'
import {build} from 'esbuild'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
const temp=await mkdtemp(join(tmpdir(),'sindremobile-desk-requests-')),out=join(temp,'adapter.mjs')
const mark='sindremobile.fictitious.desk.test'
await build({entryPoints:[fileURLToPath(new URL('../templates/orders/app/adapter.ts',import.meta.url))],outdir:undefined,outfile:out,bundle:true,platform:'node',format:'esm',logLevel:'silent',plugins:[{name:'fixture-transport',setup(b){b.onResolve({filter:/^sindremobile\/network$/},()=>({path:'wire',namespace:'synthetic-desk'}));b.onLoad({filter:/.*/,namespace:'synthetic-desk'},()=>({contents:'export const http={request(...a){return globalThis[Symbol.for("'+mark+'")](...a)}}'}))}}]})
const {createDesk}=await import(pathToFileURL(out));after(async()=>{delete globalThis[Symbol.for(mark)];await rm(temp,{recursive:true,force:true})})
const reader=()=>createDesk('https://workspace.invalid')
const A='a'.repeat(64),B='b'.repeat(64),deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise}}
function fixture({onLogin,onLogout,onRead}={}){
  const deleted=[]
  globalThis[Symbol.for(mark)]=async(url,opt)=>{
    const path=new URL(url).pathname,key=opt.headers?.Authorization?.slice(7)
    if(path==='/api/session'&&opt.method==='POST')return {data:{token:await(onLogin?.(opt.json.code)??(opt.json.code==='alpha'?A:B))}}
    if(path==='/api/session'&&opt.method==='DELETE'){deleted.push(key);await onLogout?.(key);return {data:undefined}}
    if(path==='/api/orders'&&opt.method==='GET'){if(!key)throw Error('unauthed-fixture');await onRead?.();return {data:{profile:{member:key===A?'alpha':'bravo',canUpload:false},orders:[]}}}
    throw Error('unexpected fixture route')
  }
  return deleted
}
test('较慢的旧登录不能替换新账号，迟到签发的旧会话会被撤销',async()=>{
  const late=deferred(),started=deferred(),deleted=fixture({onLogin(code){if(code==='alpha'){started.resolve();return late.promise}return B}})
  const desk=reader();const old=desk.login('alpha').then(()=>false,()=>true);await started.promise
  await desk.login('bravo');late.resolve(A)
  assert.equal(await old,true);assert.equal((await desk.list()).profile.member,'bravo');assert.ok(deleted.includes(A))
})
test('退出后原账号在途的订单列表不会进入新会话',async()=>{
  const late=deferred(),started=deferred();let first=true
  fixture({onRead(){if(first){first=false;started.resolve();return late.promise}}})
  const desk=reader();await desk.login('alpha');const old=desk.list().then(()=>false,()=>true);await started.promise
  await desk.logout();await desk.login('bravo');late.resolve()
  assert.equal(await old,true);assert.equal((await desk.list()).profile.member,'bravo')
})
test('离开旧账户的服务器确认再晚也不能清除新账户',async()=>{
  const late=deferred(),started=deferred();fixture({onLogout(key){if(key===A){started.resolve();return late.promise}}})
  const desk=reader();await desk.login('alpha');const leaving=desk.logout();await started.promise;await desk.login('bravo')
  late.resolve();await leaving;assert.equal((await desk.list()).profile.member,'bravo')
})
