import assert from 'node:assert/strict'
import test from 'node:test'
import { loadExpoFetch, supportedExpoVersion } from '../src/network/http/expo-fetch.ts'
import { HttpRequestError, makeHttpMethods, requestIn } from '../src/network/http/request.ts'
import { HttpError } from '../src/network/response.ts'

const url = 'https://fixture.invalid/status'
const reason = expected => e => e instanceof HttpRequestError && e.reason === expected
test('原生只认已审核 Expo 的命名 fetch；不识别版本、不存在或加载失败均不开全局请求', async () => {
  const read = (version, fetch) => id => id === 'expo/package.json' ? { version } : { fetch }
  const handoff = () => {}
  assert.equal(loadExpoFetch(read(supportedExpoVersion, handoff)), handoff)
  assert.equal(loadExpoFetch(read('58.1.5', handoff)), undefined)
  assert.equal(loadExpoFetch(read(supportedExpoVersion, 'not a function')), undefined)
  assert.equal(loadExpoFetch(() => { throw Error('missing Expo') }), undefined)
  let fired = 0
  const original = globalThis.fetch
  globalThis.fetch = async () => { fired++; return Response.json('wrong transport') }
  try {
    const http = makeHttpMethods(() => 'rn', undefined, () => undefined)
    await assert.rejects(http.request(url), reason('unsupported_platform'))
    assert.equal(fired, 0)
  } finally { globalThis.fetch = original }
})
test('原生安全方法 no redirect/no credentials；HEAD/204 不读取空响应正文', async () => {
  let loads = 0, sends = 0
  const transport = (dest, options) => {
    sends++
    assert.equal(dest, url); assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'error')
    assert.equal(options.body, undefined)
    if (options.method === 'GET') return Promise.resolve(Response.json({ demo: true }, { headers: { 'X-Result': 'ok' } }))
    return Promise.resolve({ ok: true, status: options.method === 'HEAD' ? 200 : 204, headers: new Headers(),
      text: () => { assert.fail('不能读无正文结果') } })
  }
  const http = makeHttpMethods(() => 'rn', undefined, () => { loads++; return transport })
  const data = await http.request(url)
  assert.equal(data.status, 200); assert.deepEqual(data.data, { demo: true }); assert.equal(data.headers['x-result'], 'ok')
  assert.equal((await http.request(url,{method:'HEAD'})).data, undefined)
  assert.equal((await http.request(url,{method:'OPTIONS'})).status, 204)
  assert.deepEqual([loads,sends], [3,3])
})
test('原生未指定幂等契约的写入、伪装方法与带正文 OPTIONS 在网络前按原因拒绝', async () => {
  const deny = () => assert.fail('不能发送')
  const http = makeHttpMethods(() => 'rn', undefined, () => deny)
  for (const method of ['POST','PUT','PATCH','DELETE']) {
    await assert.rejects(http.request(url,{method,json:{draft:true}}),reason('unsupported_method'))
    await assert.rejects(http.request(url,{method}),reason('unsupported_method'))
  }
  await assert.rejects(http.post(url,{ toJSON() { assert.fail('不能序列化未支持的写入') } }),reason('unsupported_method'))
  await assert.rejects(http.request(url,{method:'OPTIONS',json:1}),reason('invalid_input'))
  for (const key of ['X-HTTP-Method','X-HTTP-Method-Override','X-Method-Override'])
    await assert.rejects(http.request(url,{headers:{[key]:'DELETE'}}),reason('invalid_input'))
})
test('原生超时与取消分开、无自动重试；503 保留 HTTP 状态，意外已跟随的响应不被当作成功', async () => {
  let aborts=0, starts=0
  const slow = (_url, options) => new Promise((_, reject) => {
    starts++; options.signal.addEventListener('abort',()=>{aborts++;reject(Error('untrusted timeout text'))},{once:true})
  })
  const pre = new AbortController(); pre.abort()
  await assert.rejects(requestIn('rn',undefined,url,{signal:pre.signal},slow),reason('cancelled'))
  const active = requestIn('rn',undefined,url,{},slow)
  active.cancel(); active.cancel(); await assert.rejects(active,reason('cancelled'))
  await assert.rejects(requestIn('rn',undefined,url,{timeout:5},slow),reason('timeout'))
  assert.deepEqual([starts,aborts],[2,2])
  await assert.rejects(requestIn('rn',undefined,url,{},async()=>new Response('private fixture',{status:503})),
    e=>e instanceof HttpError && e.status===503 && !e.message.includes('fixture'))
  await assert.rejects(requestIn('rn',undefined,url,{},async()=>({ok:true, status:200,redirected:true})),reason('network'))
})
