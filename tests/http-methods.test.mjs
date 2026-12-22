import test from 'node:test'
import assert from 'node:assert/strict'
import { requestIn, HttpRequestError, makeHttpMethods } from '../src/network/http/request.ts'
import { HttpError } from '../src/network/response.ts'
import { request as nativeRequest } from '../src/network/http/index.native.ts'
const url = 'https://fixture.invalid/notes'
const reason = r => e => e instanceof HttpRequestError && e.reason === r
const ok = (body = { accepted: true }) => Response.json(body)
function fakeWx() {
  let success, fail, aborts = 0
  const calls = []
  return {
    calls, success: r => success(r), fail: e => fail(e), aborts: () => aborts,
    api: { request(spec) {
      calls.push(spec)
      const promise = new Promise((a,b) => { success = a; fail = b })
      // 故意不让 abort 完成原生 Promise，SDK 仍须及时退出。
      return Object.assign(promise, { abort() { aborts++ } })
    } },
  }
}
test('H5 JSON 写入只编码一次、不默带凭据、不跟随重定向；保留状态和可读响应头', async () => {
  for (const method of ['POST','PUT','PATCH','DELETE']) {
    let sent = 0
    const x = await requestIn('h5', undefined, url, { method, json: { title: '试用' }, headers: { 'X-Tag': 'sample' } },
      async (dest, init) => {
        sent++; assert.equal(dest,url); assert.equal(init.method,method); assert.equal(init.body,'{"title":"试用"}')
        assert.equal(init.credentials,'omit'); assert.equal(init.redirect,'error'); assert.equal(init.headers['x-tag'],'sample')
        assert.equal(init.headers['content-type'],'application/json')
        return Response.json({id:2},{status:201,headers:{'X-Example':'one','Set-Cookie':'fixture=local'}})
      })
    assert.equal(sent,1); assert.deepEqual(x.data,{id:2}); assert.equal(x.status,201)
    assert.equal(x.headers['x-example'],'one'); assert.equal(x.headers['set-cookie'],undefined)
  }
})
test('HEAD、204、205 不做 JSON 解析；OPTIONS 可读 Allow；显式文本保留空串', async () => {
  for (const [method,status] of [['HEAD',200],['DELETE',204],['OPTIONS',205]]) {
    const r = await requestIn('h5',undefined,url,{method},async () => new Response(null,{status,headers:{allow:'GET, POST'}}))
    assert.equal(r.data,undefined); assert.equal(r.headers.allow,'GET, POST'); assert.equal(r.status,status)
  }
  const r = await requestIn('h5',undefined,url,{responseType:'text'},async () => new Response(''))
  assert.equal(r.data,'')
})
test('HTTP 失败不重试；非 JSON 和网络错误不把服务端文本或业务地址写进错误', async () => {
  let sends = 0
  await assert.rejects(requestIn('h5',undefined,url,{method:'POST',json:null},async () => {
    sends++; return new Response('fixture-body-not-to-display',{status:503})
  }), e => e instanceof HttpError && e.status === 503 && !e.message.includes('fixture'))
  assert.equal(sends,1)
  await assert.rejects(requestIn('h5',undefined,url,{},async () => new Response('fixture-body-not-to-display')),
    e => e instanceof SyntaxError && !e.message.includes('fixture'))
  await assert.rejects(requestIn('h5',undefined,url,{},async () => { throw Error('fixture-address') }),
    e => reason('network')(e) && !e.message.includes('fixture'))
})
test('无效方法、明文/含密码地址、GET/HEAD 正文及错误头在发送前报错', async () => {
  let calls = 0
  const loop = {}; loop.self = loop
  for (const [u, options] of [['http://fixture.invalid',{}],['https://a:b@fixture.invalid',{}],[url,{method:'CONNECT'}],
    [url,{method:'GET',json:0}],[url,{method:'HEAD',json:false}],[url,{method:'POST',json:loop}],
    [url,{timeout:0}],[url,{headers:{cookie:'x'}}],[url,{headers:{'x-a':'x\r\nunsafe'}}],
    [url,{headers:{'x-a':'one','X-A':'two'}}]]) {
    await assert.rejects(requestIn('h5',undefined,u,options,async () => {calls++;return ok()}),reason('invalid_input'))
  }
  assert.equal(calls,0)
})
test('开始前已取消绝不发送，读取响应正文过程中也会超时', async () => {
  let calls = 0
  const ctrl = new AbortController(); ctrl.abort()
  await assert.rejects(requestIn('h5',undefined,url,{signal:ctrl.signal},async () => {calls++;return ok()}),reason('cancelled'))
  assert.equal(calls,0)
  let observed = false
  await assert.rejects(requestIn('h5',undefined,url,{timeout:8},async (_u,options) => ({
    status:200, ok:true, headers:new Headers(),
    text:() => new Promise((_,reject) => options.signal.addEventListener('abort',()=>{observed=true;reject(Error())},{once:true})),
  })),reason('timeout'))
  assert.equal(observed,true)
})
test('微信六种公开方法发原生任务，JSON、显式头、状态码和空正文与浏览器一致', async () => {
  for (const method of ['GET','POST','PUT','DELETE','HEAD','OPTIONS']) {
    const wx = fakeWx(), writes = ['POST','PUT','DELETE'].includes(method)
    const p = requestIn('weapp',wx.api,url,{method,json:writes ? {a:2} : undefined, headers:{'X-Sample':'ordinary'}})
    assert.equal(wx.calls.length,1); assert.equal(wx.calls[0].method,method)
    assert.equal(wx.calls[0].data,writes?'{"a":2}':undefined); assert.equal(wx.calls[0].header['x-sample'],'ordinary')
    assert.equal(wx.calls[0].dataType,'text'); assert.equal(wx.calls[0].responseType,'text')
    wx.success({statusCode:200, data:'{"a":2}',header:{ETag:'item-1'}})
    const r = await p; assert.equal(r.status,200); assert.equal(r.headers.etag,'item-1')
    if (method === 'HEAD') assert.equal(r.data,undefined); else assert.deepEqual(r.data,{a:2})
  }
})
test('微信不偷偷把 PATCH 变成 POST；未接原生即明确不支持', async () => {
  const wx = fakeWx()
  await assert.rejects(requestIn('weapp',wx.api,url,{method:'PATCH',json:1}),reason('unsupported_method'))
  await assert.rejects(nativeRequest(url,{method:'POST',json:1}),reason('unsupported_platform'))
  assert.equal(wx.calls.length,0)
})
test('微信 task.cancel 和外部信号结束等待且各只中止一次，迟到的成功不覆盖结果', async () => {
  for (const external of [true,false]) {
    const wx = fakeWx(), ctrl = new AbortController()
    const p = requestIn('weapp',wx.api,url,{method:'POST',json:{x:1},signal:ctrl.signal})
    if (external) ctrl.abort(); else p.cancel()
    p.cancel(); ctrl.abort()
    wx.success({statusCode:201, data:'{}'})
    await assert.rejects(p,reason('cancelled')); assert.equal(wx.aborts(),1); assert.equal(wx.calls.length,1)
  }
})
test('微信超时与 HTTP 错误分开，不解析、不输出错误响应；快捷 POST 复用同一请求', async () => {
  let wx = fakeWx(), p = requestIn('weapp',wx.api,url,{method:'DELETE',timeout:6})
  await assert.rejects(p,reason('timeout')); assert.equal(wx.aborts(),1)
  wx = fakeWx(); p = requestIn('weapp',wx.api,url,{method:'PUT',json:{}})
  wx.success({statusCode:429,data:'fixture-secret-body',header:{}})
  await assert.rejects(p,e=>e instanceof HttpError && e.status===429 && !e.message.includes('fixture')); assert.equal(wx.calls.length,1)
  wx = fakeWx(); const methods = makeHttpMethods(()=>'weapp',wx.api)
  const created = methods.post(url,{caption:'A'}); wx.success({statusCode:201,data:'{"id":1}',header:{}})
  assert.deepEqual(await created,{id:1}); assert.equal(wx.calls[0].method,'POST')
})
