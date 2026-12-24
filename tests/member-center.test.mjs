import test from 'node:test'
import assert from 'node:assert/strict'
import {createMemberCenter} from '../src/membership/center.ts'
const now='2026-12-24T00:00:00Z',later='2026-12-24T02:00:00Z'
const snapshot=()=>({serverTime:now,plans:[{id:'studio',title:'工作室',amountMinor:100,currency:'CNY',period:'月',autoRenew:false,cancelGuide:'到期不续'}],usage:[{id:'mesh',title:'模型',used:3,limit:2,unit:'个'}],points:null,orders:[],sessions:[{id:'public-session-1',title:'本次访问',current:true,createdAt:now,expiresAt:later}]})
test('会员中心一次读取、按公开字段复制冻结，不将无提供方误报为零',async()=>{
  let calls=0;const src=snapshot();src.sessions[0].privateValue='synthetic-test-only';const a=createMemberCenter(async()=>{calls++;return src})
  const v=await a.getOverview();assert.equal(calls,1);assert.equal(v.points,null);assert.deepEqual(v.orders,[]);assert.equal(v.usage[0].used,3);assert.equal(v.usage[0].limit,2)
  assert.equal(Object.hasOwn(v.sessions[0],'privateValue'),false);assert.equal(Object.isFrozen(v.plans[0]),true);src.plans[0].title='改动';assert.equal(v.plans[0].title,'工作室')
  assert.equal((await a.getPlans())[0].title,'改动');assert.equal((await a.getSessions())[0].id,'public-session-1')
  assert.equal(await createMemberCenter(async()=>({...snapshot(),points:0})).getBalance(),0)
})
test('过期账户、非法结构、重复编号和无效有效期不会披露为可信状态',async()=>{
  let release;const a=createMemberCenter(()=>new Promise(r=>{release=r}));const pending=a.getOrders();a.invalidate();release(snapshot());await assert.rejects(pending,/账号已切换/)
  const abort=new AbortController();abort.abort();let sent=false;await assert.rejects(createMemberCenter(async()=>{sent=true;return snapshot()}).getUsage(abort.signal));assert.equal(sent,false)
  for(const mutation of [s=>delete s.points,s=>s.usage.push(s.usage[0]),s=>s.sessions[0].expiresAt=now,s=>s.sessions.push({...s.sessions[0],id:'other'}),s=>s.orders=[{reference:'ok',state:'apparentlyPaid',amountMinor:4,currency:'CNY'}]]) {
    const raw=snapshot();mutation(raw);await assert.rejects(createMemberCenter(async()=>raw).getOverview(),/无法核对/)
  }
})

import {createAccount} from '../src/membership/account.ts'
import {createSubscription} from '../src/membership/subscription.ts'

test('请求找回不等于密码已改；只允许修改本人显示名，必须重新向平台读取',async()=>{
  let name='工作室',reset='',updated
  const service={login:async()=> 'synthetic-abcdefghijklmnop',me:async()=>({id:'origin',displayName:name}),revoke:async()=>{},requestReset:async(s)=>{reset=s},updateInfo:async(t,v)=>{assert.match(t,/synthetic/);updated={...v};name=v.displayName}}
  const a=createAccount(service)
  assert.equal(await a.resetPassword('synthetic@example.test'),undefined);assert.equal(reset,'synthetic@example.test');assert.equal(a.get().state,'anonymous')
  await assert.rejects(a.updateInfo({displayName:'访客'}),/请先/)
  await a.login({});assert.deepEqual(await a.updateInfo({displayName:' 编辑工作室 ',role:'admin'}),{id:'origin',displayName:'编辑工作室'})
  assert.deepEqual(updated,{displayName:'编辑工作室'});assert.equal((await a.getInfo()).displayName,'编辑工作室')
  await assert.rejects(a.updateInfo({displayName:3}),/有效显示名/)
})
test('停自动续费/恢复请求，用户拒绝不写，客户端异常只查询回执；账户隔离',async()=>{
  let n=0,state='pending',simulateLost=true
  const host={status:async()=>({state:'active',autoRenew:true,endAt:later}),prepare:async(action)=>({ticket:'ref.'+action,action,title:'账户订阅',explanation:action==='restore'?'向官方恢复渠道核对已有权益':'停止未来自动续费，当前权益按服务端期限有效',serverTime:now,expiresAt:later}),
    apply:async()=>{n++;if(simulateLost)throw Error('synthetic network loss')},receipt:async ticket=>({ticket,state})}
  const s=createSubscription(host)
  assert.equal((await s.getStatus()).autoRenew,true)
  assert.deepEqual(await s.cancel(()=>false),{state:'declined'});assert.equal(n,0)
  assert.deepEqual(await s.cancel(v=>v.action==='cancel-renewal'),{ticket:'ref.cancel-renewal',state:'pending'});assert.equal(n,1)
  await assert.rejects(s.restore(()=>true),/先核对/);state='applied'
  assert.deepEqual(await s.getReceipt(s.getPending()),{ticket:'ref.cancel-renewal',state:'applied'});assert.equal(s.getPending(),null)
  simulateLost=false;assert.deepEqual(await s.restore(()=>true),{ticket:'ref.restore',state:'applied'});assert.equal(n,2)
  let done,started;const wait=new Promise(r=>started=r)
  const inflight=s.cancel(async()=>{started();return new Promise(r=>done=r)});await wait;s.invalidate();done(true)
  await assert.rejects(inflight,/账号已切换/);assert.equal(n,2);assert.equal(s.getPending(),null)
})
