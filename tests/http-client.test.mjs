import test from 'node:test'
import assert from 'node:assert/strict'
import {clientFor} from '../src/network/http/client.ts'
import {requestIn,HttpRequestError} from '../src/network/http/request.ts'
import {HttpError} from '../src/network/response.ts'

const fixture = fn => (url, options) => requestIn('h5',undefined,url,options,fn)
test('未声明幂等的写入不会因 401/503 自动重发，拦截器不泄漏请求地址与正文',async()=>{
  let attempts=0, refreshes=0, events=[]
  const c=clientFor(fixture(async(url, init)=>{
    attempts++
    assert.equal(url,'https://example.invalid/api/orders');assert.equal(init.redirect,'error')
    return new Response(null,{status:attempts===1?401:503})
  }),'https://example.invalid/api/',{retries:2,after:r=>events.push(r),auth:{
    token:()=>undefined,refresh:async()=>{refreshes++}
  }})
  for(const code of [401,503]) await assert.rejects(c.post('orders',{label:'fixture'}),e=>e instanceof HttpError&&e.status===code)
  assert.equal(attempts,2);assert.equal(refreshes,0)
  assert.deepEqual(events.map(r=>[r.attempts,r.ok,r.status]),[[1,false,401],[1,false,503]])
  assert.deepEqual(Object.keys(events[0]).sort(),['attempts','method','ms','ok','status'])
})
test('显式写入重试保留 JSON 快照和同一键，总超时、取消不多发请求',async()=>{
  let attempts=0,wires=[],incoming=[]
  const c=clientFor(fixture(async(url,init)=>{
    attempts++;wires.push(init.body);incoming.push(init.headers['idempotency-key'])
    return attempts===1?new Response(null,{status:502}):Response.json({ok:true})
  }),'https://example.invalid/',{retries:1})
  let encoded=0
  assert.deepEqual(await c.post('orders',{toJSON(){return {n:++encoded}}},{idempotencyKey:'fixture-one'}),{ok:true})
  assert.equal(encoded,1);assert.deepEqual(wires,['{"n":1}','{"n":1}']);assert.deepEqual(incoming,['fixture-one','fixture-one'])
  let sends=0, release
  const gated=clientFor(fixture(async()=>{sends++;return Response.json({})}),'https://example.invalid/',{
    before:()=>new Promise(resolve=>{release=resolve})
  })
  const a=gated.request('orders');a.cancel();await assert.rejects(a,e=>e instanceof HttpRequestError&&e.reason==='cancelled')
  release()
  await assert.rejects(gated.get('orders',{timeout:15}),e=>e instanceof HttpRequestError&&e.reason==='timeout')
  release();await Promise.resolve();assert.equal(sends,0)
})
test('基础地址不能被相对路径替换，原生无键不能执行调用方的序列化代码',async()=>{
  let sent=0, serialized=0
  const c=clientFor(fixture(async()=>{sent++;throw Error()}),'https://example.invalid/v1',{},true)
  for(const path of ['https://other.invalid','//other.invalid','../orders','/a/%2fother','%2e%2e/escape'])
    await assert.rejects(c.get(path),e=>e instanceof HttpRequestError&&e.reason==='invalid_input')
  await assert.rejects(c.post('/orders',{toJSON(){serialized++}}),e=>e.reason==='unsupported_method')
  assert.equal(sent,0);assert.equal(serialized,0)
})
