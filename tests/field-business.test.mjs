import test from 'node:test'
import assert from 'node:assert/strict'
import { createDraft } from '../src/storage/draft.ts'
import { createAppLock } from '../src/app/lock.ts'
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

function memStore() {
  const map=new Map()
  return {map,async get(key){return {ok:true,value:structuredClone(map.get(key))}},async set(key,x){map.set(key,structuredClone(x));return {ok:true}}}
}
const isString=v=>typeof v==='string'
test('草稿：离线编辑无网络写入；同一 scope 重开恢复，其他 scope 不可见',async()=>{
  const s=memStore(),a=createDraft('a','',isString,s),b=createDraft('b','',isString,s)
  await a.save('local')
  assert.equal((await createDraft('a','',isString,s).read()).dirty,true)
  assert.equal((await b.read()).value,'')
  await assert.rejects(a.sync({write:async()=>{throw Error('offline')}}))
  assert.equal((await a.read()).value,'local')
})
test('冲突或回执丢失不能丢草稿或覆盖远端；仅用户主动采用的最新远端值可替换',async()=>{
  const s=memStore(),d=createDraft('a','',isString,s)
  let remote={revision:1,value:'original'}, writes=0
  const api={read:async()=>remote,write:async(value,rev)=>{
    writes++;if(rev!==remote.revision)return {status:'conflict',snapshot:remote}
    remote={revision:rev+1,value};throw Error('missing acknowledgement')}}
  assert.equal((await d.refresh(api)).draft.value,'original')
  await d.save('new');await assert.rejects(d.sync(api));assert.equal(remote.value,'new')
  assert.equal((await d.refresh(api)).status,'conflict');assert.equal(writes,1)
  remote={revision:3,value:'newer'}
  assert.equal((await d.sync(api)).status,'conflict')
  assert.deepEqual((await d.read()),{schema:1,revision:1,dirty:true,value:'new'})
  assert.equal((await d.useRemote(api)).value,'newer');assert.equal((await d.read()).dirty,false)
})
test('损坏缓存、服务端不合法或倒退版本不得覆盖；同 scope 的变更依序执行',async()=>{
  const s=memStore(),d=createDraft('r','',isString,s),e=createDraft('r','',isString,s)
  await Promise.all([d.save('first'),e.save('second')]);assert.equal((await d.read()).value,'second')
  await assert.rejects(d.sync({write:async()=>({status:'saved',snapshot:{revision:0,value:'bad'}})}))
  assert.equal((await d.sync({write:async()=>({status:'saved',snapshot:{revision:4,value:'second'}})})).draft.dirty,false)
  await assert.rejects(d.refresh({read:async()=>({revision:1,value:'old'})}))
  s.map.set('draft.v1.r',{unknown:true})
  await assert.rejects(e.save('third'));assert.deepEqual(s.map.get('draft.v1.r'),{unknown:true})
})
function life() {
  let state='foreground',notify
  return {getState:()=>({ok:true,value:state}),onChange(fn){notify=fn;return {ok:true,value:()=>{notify=null}}},go(next){if(notify)notify({previous:state,state:next,resumed:false});state=next}}
}
test('应用锁：初始关闭、失焦遮挡、短时恢复、到期再认证，注销/重复回收安全',async()=>{
  const l=life();let time=0,n=0
  const g=createAppLock(async()=>{n++;return {ok:true,value:true}},{lifecycle:l,afterMs:30,now:()=>time})
  assert.equal(g.state(),'locked')
  const states=[];const off=g.subscribe(s=>states.push(s))
  await Promise.all([g.unlock(),g.unlock()]);assert.equal(n,1);assert.equal(g.state(),'unlocked')
  l.go('inactive');assert.equal(g.state(),'covered');l.go('foreground');assert.equal(g.state(),'unlocked')
  l.go('background');assert.equal(g.state(),'covered');time=29;l.go('foreground');assert.equal(g.state(),'unlocked')
  l.go('background');time=59;l.go('foreground');assert.equal(g.state(),'locked')
  off();g.dispose();g.dispose();assert.equal((await g.unlock()).ok,false);assert.ok(states.includes('covered'))
})
test('系统拒绝、观察器不可用及等待验证中再锁定/退后台，均不得误解锁',async()=>{
  const dead={getState:()=>({ok:true,value:'foreground'}),onChange:()=>({ok:false,reason:'unsupported',message:'none'})}
  let calls=0
  const unavailable=createAppLock(async()=>{calls++;return {ok:true,value:true}},{lifecycle:dead})
  assert.equal((await unavailable.unlock()).ok,false);assert.equal(calls,0)
  const l=life();let settle
  const g=createAppLock(()=>new Promise(resolve=>settle=resolve),{lifecycle:l})
  const one=g.unlock();await Promise.resolve();g.lock();settle({ok:true,value:true})
  assert.equal((await one).ok,false);assert.equal(g.state(),'locked')
  const two=g.unlock();await Promise.resolve();l.go('background');l.go('foreground');settle({ok:true,value:true});assert.equal((await two).ok,false)
  const three=g.unlock();await Promise.resolve();settle({ok:false,reason:'permission_denied',message:'denied'});assert.equal((await three).reason,'permission_denied')
})
test('三个模板是独立可编辑工程，不引入垂直领域运行依赖',()=>{
  const root=fileURLToPath(new URL('../',import.meta.url)),tmp=mkdtempSync(join(tmpdir(),'sm-templates-'))
  try{
    for(const [mode,start] of [['form','inspection'],['booking','booking'],['dashboard','dashboard']]){
      const out=join(tmp,mode)
      execFileSync(process.execPath,[join(root,'templates/shop/create.mjs'),out,mode])
      assert.match(readFileSync(join(out,'examples/field-notes/pages/index/start.ts'),'utf8'),new RegExp("= '"+start+"'"))
      assert.equal(JSON.parse(readFileSync(join(out,'package.json'))).dependencies.react,'18.3.1')
      assert.ok(readFileSync(join(out,'demo/service.mjs'),'utf8').includes('/api/field'))
      assert.ok(readFileSync(join(out,'examples/field-notes/pages/index/index.tsx'),'utf8').includes('确认同步草稿'))
    }
  }finally{rmSync(tmp,{recursive:true,force:true})}
})
