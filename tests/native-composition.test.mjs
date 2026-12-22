import test from 'node:test'
import assert from 'node:assert/strict'
import { http, HttpRequestError } from '../src/network/index.native.ts'
import { TransferError } from '../src/network/transfer/index.native.ts'
import { createAudio, unsupportedAudio } from '../src/media/audio/session.ts'

test('统一原生 HTTP 根接口不丢方法，不使用全局 fetch 或隐式回退', async () => {
  let sent = 0
  const previous = globalThis.fetch
  globalThis.fetch = () => { sent++; throw Error('不得回退为全局请求') }
  try {
    const dest = 'https://example.invalid/fixture'
    const missing = e => e instanceof HttpRequestError && e.reason === 'unsupported_platform'
    await assert.rejects(http.get(dest), missing)
    await assert.rejects(http.request(dest), missing)
    await assert.rejects(http.post(dest, {}), missing)
    const unsupported = e => e instanceof TransferError && e.reason === 'unsupported'
    const up = http.upload(dest, {file:{}}), down = http.download(dest)
    assert.equal(typeof up.cancel, 'function')
    assert.equal(typeof down.cancel, 'function')
    await Promise.all([assert.rejects(up, unsupported), assert.rejects(down, unsupported)])
    assert.equal(sent, 0)
  } finally { globalThis.fetch = previous }
})

test('原生默认媒体未绑定时保持同一 API，且不触发开始回调', async () => {
  let started = 0
  const audio = createAudio(unsupportedAudio('NATIVE'))
  assert.equal((await audio.record({onStart: () => started++})).reason, 'unsupported')
  assert.equal((await audio.play('synthetic')).reason, 'unsupported')
  assert.equal(started, 0)
})
