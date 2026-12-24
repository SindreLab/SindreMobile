import test from 'node:test'
import assert from 'node:assert/strict'
import {createMembership} from '../src/membership/index.ts'
const base={tier:'Studio',state:'active',serverTime:'2026-01-01T12:00:00Z',validUntil:'2026-02-01T12:00:00Z',features:['file.upload','file.upload']}
const quote={reference:'q1',planId:'month',title:'演示计划',channel:'custom',amountMinor:1200,currency:'CNY',billingPeriod:'一个月',autoRenew:false,cancelGuide:'不自动续订',serverTime:base.serverTime,validUntil:base.validUntil}
test('每次从服务端读取；到期或访客不保留此前额度，离线不伪造 active',async()=>{let s=base,n=0
 const m=createMembership({status:async()=>{n++;if(!s)throw Error('offline');return s}})
 assert.ok(await m.hasAccess('file.upload'));assert.deepEqual((await m.getStatus()).features,['file.upload'])
 s={...base,validUntil:base.serverTime};assert.equal(await m.isActive(),false);assert.equal(await m.hasAccess('file.upload'),false)
 s={...base,state:'guest'};assert.equal(await m.hasAccess('file.upload'),false);s=null;await assert.rejects(m.getStatus());assert.equal(n,6)})
test('无已选渠道、报价错配与用户拒绝都不会弹出支付；无外部请求',async()=>{
 let opened=0,selection=quote;const s={status:async()=>base,quote:async()=>selection,order:async()=>({reference:'q1',state:'paid'})}
 const present={channel:'custom',present:async()=>{opened++}};const m=createMembership(s,present),go=(channel,confirm)=>m.checkout({planId:'month',channel,confirm})
 await assert.rejects(go('alipay',()=>true));assert.equal((await go('custom',()=>false)).state,'cancelled')
 selection={...quote,amountMinor:-1};await assert.rejects(go('custom',()=>true));assert.equal(opened,0)
})
test('演示渠道回调不是付款：处理中/回执丢失不重开；退款由服务器确认（无实付）',async()=>{
 let serverState='pending',opened=0;const m=createMembership({status:async()=>base,quote:async()=>quote,order:async ref=>{if(!serverState)throw Error('offline');return {reference:ref,state:serverState}}},{channel:'custom',present:async()=>{opened++;throw Error('interrupted')}})
 const buy=()=>m.checkout({planId:'month',channel:'custom',confirm:async data=>{assert.equal(data.amountMinor,1200);assert.equal(data.autoRenew,false);return true}})
 assert.equal((await buy()).state,'pending');assert.equal(m.getPendingReference(),'q1');await assert.rejects(buy());serverState=null;await assert.rejects(m.getOrder('q1'));assert.equal(opened,1)
 serverState='refunded';assert.equal((await m.getOrder('q1')).state,'refunded');assert.equal(m.getPendingReference(),null);assert.equal(opened,1)
})
