import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createAI } from 'sindremobile/ai'
import { createMediaPipeAI } from 'sindremobile/ai/mediapipe-web'

const bytes = Uint8Array.of(29, 44, 71)
const sha256 = createHash('sha256').update(bytes).digest('hex')
const model = (extra = {}) => ({ id: 'demo', version: '1', license: 'test-only',
  size: bytes.length, sha256, load: async () => bytes, ...extra })
const output = n => [{ headIndex: 0, headName: '', categories: [
  { index: n, score: .9, categoryName: 'test', displayName: '' },
] }]
function fixture({ asset = {}, open, classify = async n => output(n) } = {}) {
  const count = { load: 0, open: 0, close: 0 }
  const session = { classify, close() { count.close++ } }
  const ai = createAI({
    models: [model({ load: async () => { count.load++; return bytes }, ...asset })],
    backend: { name: 'TEST', available: () => true, async open(b, s) {
      count.open++; assert.deepEqual(b, bytes)
      return open ? open(session, s) : session
    } },
  })
  return { ...ai, count }
}
function deferred() {
  let resolve, reject
  const promise = new Promise((r, j) => { resolve = r; reject = j })
  return { promise, resolve, reject }
}
test('缺后端、SSR/小程序降级在模型读取和 SDK 加载前结束', async () => {
  let calls = 0
  const ai = createAI({ models: [model({ load: async () => { calls++; return bytes } })] })
  assert.equal((await ai.vision.classify('image')).reason, 'unsupported')
  assert.equal((await createMediaPipeAI(async () => { calls++ }).models.preload()).reason, 'unsupported')
  assert.equal(calls, 0)
})
test('注册/查询无副作用，预热与两个业务调用共享同一实例', async () => {
  const { models, vision, count } = fixture()
  assert.equal(models.getAll()[0].state, 'idle')
  assert.equal(count.load, 0)
  const [warm, one, two] = await Promise.all([models.preload(), vision.classify(1), vision.classify(2)])
  assert.equal(warm.ok, true); assert.deepEqual(one.value, output(1)); assert.deepEqual(two.value, output(2))
  assert.deepEqual(count, { load: 1, open: 1, close: 0 })
  assert.equal(models.getAll()[0].state, 'ready')
  await models.clearCache(); await models.clearCache()
  assert.equal(count.close, 1); assert.equal(models.getAll()[0].state, 'idle')
  assert.equal((await vision.classify(3)).ok, true); assert.equal(count.open, 2)
})
test('拒绝错误长度或摘要，不进入后端；失败可重试', async () => {
  const error = fixture({ asset: { size: 4 } })
  assert.equal((await error.models.preload()).ok, false); assert.equal(error.count.open, 0)
  let attempt = 0
  const retry = fixture({ asset: { load: async () => ++attempt === 1 ? Uint8Array.of(1, 2, 3) : bytes } })
  assert.equal((await retry.vision.classify(1)).ok, false)
  assert.equal(retry.models.getAll()[0].state, 'failed'); assert.equal(retry.count.open, 0)
  assert.equal((await retry.vision.classify(1)).ok, true); assert.equal(retry.count.open, 1)
})
test('未知模型、空输入、重复 ID 与无许可配置不发起载入', async () => {
  const { models, vision, count } = fixture()
  assert.equal((await vision.classify(null)).ok, false)
  assert.equal((await models.preload('other')).reason, 'unavailable')
  assert.throws(() => models.register(model()), TypeError)
  assert.throws(() => models.register(model({ license: '' })), TypeError)
  assert.equal(count.load, 0); assert.equal((await models.remove('missing')).value, false)
})
test('加载期间 remove；忽略中止的迟到后端仍被释放，不污染新版本', async () => {
  const begun = deferred(), done = deferred()
  const { models, vision, count } = fixture({ open: async session => {
    begun.resolve(); await done.promise; return session
  } })
  const old = vision.classify(1); await begun.promise
  const removal = models.remove('demo')
  models.register(model({ version: '2' }))
  done.resolve()
  assert.equal((await old).reason, 'cancelled')
  assert.equal((await removal).value, true); assert.equal(count.close, 1)
  assert.equal(models.getAll()[0].state, 'idle')
  assert.equal((await models.preload()).ok, true)
  assert.equal(models.getAll()[0].version, '2')
})
test('排队推理串行；推理期间清理，活跃结果和排队结果均取消，不提前 close', async () => {
  const begun = deferred(), done = deferred()
  const order = []
  const { models, vision, count } = fixture({ classify: async n => {
    order.push(n); begun.resolve(); await done.promise; return output(n)
  } })
  const one = vision.classify(1), two = vision.classify(2)
  await begun.promise
  const cleared = models.clearCache()
  assert.deepEqual(order, [1]); assert.equal(count.close, 0)
  done.resolve()
  assert.equal((await cleared).ok, true); assert.equal((await one).reason, 'cancelled')
  assert.equal((await two).reason, 'cancelled'); assert.deepEqual(order, [1]); assert.equal(count.close, 1)
})
test('后端异常不向用户/日志转发原生敏感原文，随后仍可使用', async () => {
  let first = true
  const { vision } = fixture({ classify: n => {
    if (first) { first = false; throw Error('fixture-sensitive-text') }
    return output(n)
  } })
  const failure = await vision.classify(1)
  assert.equal(failure.reason, 'execution_failed'); assert.doesNotMatch(failure.message, /fixture-sensitive/)
  assert.deepEqual((await vision.classify(2)).value, output(2))
})
