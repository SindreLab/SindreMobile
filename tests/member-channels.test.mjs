import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createMembership } from 'sindremobile/membership'
import { createAlipayPresenter, createHuaweiPaymentPresenter } from 'sindremobile/membership/channels'
import { createApplePaymentPresenter } from 'sindremobile/membership/apple'
import { createWechatPaymentPresenter } from 'sindremobile/membership/wechat'

const token='52c2a878-d7d5-4ec2-9286-c98165f35c85'
const quote=(planId,channel)=>({reference:'owned-ref',planId,channel,title:'合成报价',amountMinor:1250,
  currency:'CNY',billingPeriod:'月',autoRenew:channel!=='alipay',cancelGuide:'可在商店管理',serverTime:'2026-01-01T00:00:00Z',validUntil:'2026-01-01T00:05:00Z'})
const membershipServer={quote,status:async()=>({tier:'guest',state:'guest',serverTime:'2026-01-01T00:00:00Z',validUntil:null,features:[]}),
  order:async reference=>({reference,state:'pending'})}
const hTicket={reference:'owned-ref',planId:'month',productId:'membership.month',priceType:2,currency:'CNY',priceMicros:12500000,binding:'opaque-binding'}
const aTicket={reference:'owned-ref',planId:'month',productId:'membership.month',kind:'auto-renewable',currency:'CNY',price:'12.50',accountToken:token}
const purchase={state:'verified',accountToken:token,productId:'membership.month',transactionId:'12345',signedTransaction:'fixture.payload.signature'}
const until=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {resolve,promise}}
test('provider list never silently redirects; an unavailable channel does not even request a quote; duplicate registrations fail',async()=>{
  let quotes=0, paid=0
  const alipay=createAlipayPresenter({host:{alipay:async()=>{paid++}},getTicket:async()=>({reference:'owned-ref',planId:'month',currency:'CNY',signedOrder:'method=alipay.trade.app.pay&biz_content='+encodeURIComponent('{"total_amount":"12.50"}')+'&sign=synthetic'})})
  const wx=createWechatPaymentPresenter({getTicket:async()=>{throw Error()}})
  const m=createMembership({...membershipServer,quote:async(...args)=>{quotes++;return quote(...args)}},[wx,alipay])
  assert.deepEqual(await m.getChannels(),['alipay'])
  assert.throws(()=>createMembership(membershipServer,[alipay,alipay]),/重复/)
  await assert.rejects(m.checkout({planId:'month',channel:'wechat-pay',confirm:()=>true}))
  assert.equal(quotes,0)
  await assert.rejects(m.checkout({planId:'month',channel:'huawei-iap',confirm:()=>true}))
  const no=await m.checkout({planId:'month',channel:'alipay',confirm:()=>false})
  assert.equal(no.state,'cancelled');assert.equal(paid,0)
  const yes=await m.checkout({planId:'month',channel:'alipay',confirm:()=>true})
  assert.equal(yes.state,'pending');assert.equal(paid,1)
  await assert.rejects(m.checkout({planId:'month',channel:'alipay',confirm:()=>true}),/不重复/)
})
test('logout while native ticket is in flight must not open the old wallet; native result never grants access',async()=>{
  let opens=0
  const waiting=until(),ready=until()
  const alipay=createAlipayPresenter({host:{alipay:async()=>{opens++}},getTicket:async()=>{ready.resolve();await waiting.promise;return {reference:'owned-ref',signedOrder:'method=alipay.trade.app.pay&sign=fake'}}})
  const acc=createMembership(membershipServer,alipay)
  const pending=acc.checkout({planId:'month',channel:'alipay',confirm:()=>true})
  await ready.promise;acc.invalidate();waiting.resolve()
  await assert.rejects(pending,/已变更/);assert.equal(opens,0);assert.equal(acc.getPendingReference(),null)
  await assert.rejects(alipay.present('unrelated'));assert.equal(opens,0)
})
test('StoreKit checkout talks to a real loopback service with mock StoreKit; only server-delivered proof can finish; recover does not purchase',async t=>{
  let confirmed=false,finished=0,sheets=0,submitted=0,allowDelivery=false
  const http=createServer(async(req,res)=>{
    res.setHeader('content-type','application/json')
    if(req.method==='POST'&&req.url==='/receipts'){
      let s='';for await(const c of req)s+=c
      const {reference,evidence}=JSON.parse(s)
      assert.ok(reference===null||reference==='owned-ref')
      assert.equal(evidence.signedTransaction,purchase.signedTransaction);submitted++
      if(allowDelivery) confirmed=true
      res.end(JSON.stringify({delivered:allowDelivery,transactionId:evidence.transactionId,accountToken:token}));return
    }
    if(req.url==='/order'){res.end(JSON.stringify({reference:'owned-ref',state:confirmed?'paid':'pending'}));return}
    res.writeHead(404).end()
  })
  await new Promise(r=>http.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>http.close(r)))
  const url='http://127.0.0.1:'+http.address().port
  const host={available:async()=>true,prepare:async()=> 'session-1',discard:async()=>{},
    purchase:async()=>{sheets++;return purchase},
    unfinished:async()=>({transactions:finished?[]:[purchase],hasMore:false}),finish:async()=>{finished++;return true}}
  const apple=createApplePaymentPresenter({host,getTicket:async()=>aTicket,deliver:async input=>(await fetch(url+'/receipts',{method:'POST',body:JSON.stringify(input)})).json()})
  const m=createMembership({...membershipServer,order:async()=>(await fetch(url+'/order')).json()},apple)
  const r=await m.checkout({planId:'month',channel:'apple-iap',confirm:()=>true})
  assert.equal(r.state,'pending');assert.equal(submitted,1);assert.equal(finished,0)
  allowDelivery=true
  assert.deepEqual(await apple.recoverUnfinished(token),{finished:1,hasMore:false})
  assert.equal((await m.getOrder('owned-ref')).state,'paid')
  assert.deepEqual(await apple.recoverUnfinished(token),{finished:0,hasMore:false})
  assert.equal(sheets,1);assert.equal(submitted,2);assert.equal(finished,1)
})
test('Apple lookup crossing a logout, wrong verified account, bad ack, cancellation and unsupported Host',async()=>{
  const ready=until(),waiting=until();let sheets=0,cleared=0,finished=0,delivery=0
  const host={available:async()=>true,prepare:async()=>{ready.resolve();await waiting.promise;return 'handle'},discard:async()=>{cleared++},purchase:async()=>{sheets++;return {state:'pending'}},
    unfinished:async()=>({transactions:[purchase],hasMore:false}),finish:async()=>{finished++;return true}}
  const deliver=async()=>{delivery++;return {delivered:true,transactionId:'other',accountToken:token}}
  const apple=createApplePaymentPresenter({host,getTicket:async()=>aTicket,deliver})
  const m=createMembership(membershipServer,apple)
  const p=m.checkout({planId:'month',channel:'apple-iap',confirm:()=>true})
  await ready.promise;m.invalidate();waiting.resolve();await assert.rejects(p,/已变更/)
  assert.equal(sheets,0);assert.equal(cleared,1)
  await apple.present('owned-ref');assert.equal(delivery,0)
  await assert.rejects(apple.recoverUnfinished('00000000-0000-0000-0000-000000000001'));assert.equal(delivery,0)
  await assert.rejects(apple.recoverUnfinished(token));assert.equal(delivery,1);assert.equal(finished,0)
  assert.equal(await createApplePaymentPresenter({getTicket:async()=>aTicket,deliver}).isAvailable(),false)
})
test('Huawei checks current store price before purchase, forwards unchanged signed text, consumes only after confirmed delivery; recovery paginates',async()=>{
  let price=10,purchases=0,consumed=0,proofs=0,allow=false
  const raw='{"orderId":"o1", "productId":"membership.month","developerPayload":"opaque-binding","purchaseToken":"synthetic-one"}'
  const proof={returnCode:0,inAppPurchaseData:raw,inAppDataSignature:'test-signature',signatureAlgorithm:'synthetic-sdk-enum'}
  const host={obtainProductInfo:async({skuIds})=>({returnCode:0,productInfoList:[{productId:skuIds[0],priceType:0,currency:'CNY',microsPrice:price}]}),
    createPurchaseIntent:async args=>{assert.equal(args.developerPayload,hTicket.binding);purchases++;return proof},
    consumeOwnedPurchase:async({purchaseToken})=>{assert.equal(purchaseToken,'synthetic-one');consumed++;return {returnCode:0}},
    obtainOwnedPurchases:async q=>q.continuationToken?{returnCode:0,inAppPurchaseDataList:[raw],inAppSignature:['test-signature']}:
      {returnCode:0,inAppPurchaseDataList:[],inAppSignature:[],continuationToken:'next'}}
  const h=createHuaweiPaymentPresenter({host,getTicket:async()=>({...hTicket,priceType:0}),deliver:async(ref,p)=>{
    assert.equal(ref,'owned-ref');assert.equal(p.rawPurchase,raw);proofs++;return {delivered:allow,reference:ref,orderId:'o1'}
  }})
  await assert.rejects(h.present('owned-ref'),/价格/);assert.equal(purchases,0)
  price=12500000;await assert.rejects(h.present('owned-ref'),/尚未确认/);assert.equal(consumed,0)
  assert.equal(purchases,1);allow=true
  assert.equal(await h.recoverOrder('owned-ref'),true);assert.equal(consumed,1);assert.equal(proofs,2);assert.equal(purchases,1)
})
test('Huawei malformed payload must never be reserialized for verification; absent HMS is not a usable channel',async()=>{
  let delivery=0
  const h=createHuaweiPaymentPresenter({host:{obtainProductInfo:async()=>({returnCode:0,productInfoList:[{productId:hTicket.productId,priceType:2,currency:'CNY',microsPrice:hTicket.priceMicros}]}),
    createPurchaseIntent:async()=>({returnCode:0,inAppPurchaseData:{},inAppDataSignature:'not-an-original-signed-string'})},getTicket:async()=>hTicket,deliver:async()=>{delivery++}})
  await assert.rejects(h.present(hTicket.reference),/原始/);assert.equal(delivery,0)
  assert.equal(createHuaweiPaymentPresenter({getTicket:async()=>hTicket,deliver:async()=>{}}).isAvailable(),false)
})

test('signed shop price cannot change after the user confirms; pre-handoff failure never leaves a blocked pending order',async()=>{
  let calls=0
  const wallet=createAlipayPresenter({host:{alipay:async()=>{calls++}},getTicket:async()=>({
    reference:'owned-ref',planId:'month',currency:'CNY',
    signedOrder:'method=alipay.trade.app.pay&biz_content='+encodeURIComponent('{"total_amount":"125.00"}')+'&sign=fixture'
  })})
  const m=createMembership(membershipServer,wallet)
  await assert.rejects(m.checkout({planId:'month',channel:'alipay',confirm:()=>true}),/金额/)
  assert.equal(calls,0);assert.equal(m.getPendingReference(),null)
})
