import test from 'node:test'
import assert from 'node:assert/strict'
import { getBrowserJson } from '../src/network/fetch.ts'
const url = 'https://example.invalid/feed'
test('H5 原生传输只发一次，默认不附带身份凭据', async () => {
  let calls = 0
  const value = await getBrowserJson(url, {}, async (actual, init) => {
    assert.equal(actual,url); assert.equal(init.method,'GET'); assert.equal(init.credentials,'omit')
    assert.equal(init.referrerPolicy,'no-referrer'); calls += 1
    return Response.json([{sha:'example'}])
  })
  assert.equal(calls,1); assert.deepEqual(value,[{sha:'example'}])
})
test('H5 不吞状态码，格式错误不当作成功', async () => {
  await assert.rejects(getBrowserJson(url, {}, async () => new Response('private', {status:503})),
    e => e.status === 503 && !e.message.includes('private'))
  await assert.rejects(getBrowserJson(url, {}, async () => new Response('not json')), SyntaxError)
})
test('H5 请求超时/已取消/传输期间取消时会终止请求', async () => {
  const fetcher = (_url, {signal}) => new Promise((_, reject) => {
    if (signal.aborted) reject(new Error('aborted'))
    else signal.addEventListener('abort', () => reject(new Error('aborted')), {once:true})
  })
  await assert.rejects(getBrowserJson(url, {timeout:5}, fetcher), /aborted/)
  const cancelled = new AbortController(); cancelled.abort()
  await assert.rejects(getBrowserJson(url, {signal:cancelled.signal}, fetcher), /aborted/)
  const active = new AbortController()
  const task = getBrowserJson(url, {signal:active.signal}, fetcher); active.abort()
  await assert.rejects(task, /aborted/)
})
