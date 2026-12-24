import test from 'node:test'
import assert from 'node:assert/strict'
import { createState } from '../src/state/index.ts'
import { createI18n } from '../src/i18n/index.ts'
import { createRouter, taroNavigation } from '../src/app/router.ts'
import { createLogger, createAppErrors } from '../src/app/diagnostics.ts'
test('状态快照：跳过相同值、清理订阅、处理重入和坏监听器', () => {
  const s = createState(1),
    events = []
  s.subscribe(() => {
    throw Error()
  })
  const rm = s.subscribe(() => {
    events.push(s.get())
    if (s.get() === 2) s.set(3)
  })
  s.set((v) => v + 1)
  s.set(3)
  rm()
  s.set(4)
  assert.deepEqual(events, [2, 3])
  assert.equal(s.get(), 4)
})
test('i18n 区域退化、明确默认、复数、插值和官方数值格式', () => {
  const i = createI18n(
    {
      en: { hello: 'Hi {name}', orders: { one: '{count} order', other: '{count} orders' } },
      zh: { hello: '你好 {name}', only: '中文' },
    },
    'en-US',
    'zh-CN',
  )
  assert.equal(i.t('hello', { name: 'A' }), 'Hi A')
  assert.equal(i.t('orders', { count: 2 }), '2 orders')
  assert.equal(i.t('only'), '中文')
  assert.equal(i.t('missing'), 'missing')
  assert.equal(i.number(1200), '1,200')
  i.setLanguage('zh-HK')
  assert.equal(i.t('hello', { name: 'A' }), '你好 A')
  assert.throws(() => i.setLanguage('bad space'))
})
test('路由只用内部登记页，宿主失败回滚，双击等待，同页不重推，根页不能后退', async () => {
  const calls = []
  let fail = false,
    pending
  const host = taroNavigation({
    navigateTo: async ({ url }) => {
      calls.push(url)
      if (fail) throw Error('host')
    },
    redirectTo: async ({ url }) => {
      await new Promise((r) => (pending = r))
      calls.push(url)
    },
    navigateBack: async (x) => calls.push(x.delta),
  })
  const r = createRouter({ home: '/pages/home', order: '/pages/order' }, 'home', host)
  assert.equal((await r.back()).name, 'home')
  assert.deepEqual(calls, [])
  await r.push('order', { key: 'A & B' })
  assert.equal(calls[0], '/pages/order?key=A%20%26%20B')
  await r.push('order', { key: 'A & B' })
  assert.equal(calls.length, 1)
  const swap = r.replace('home')
  await assert.rejects(r.push('order'))
  pending()
  await swap
  await r.back()
  assert.equal(r.getStack().length, 1)
  fail = true
  await assert.rejects(r.push('order'))
  assert.equal(r.get().name, 'home')
  await assert.rejects(r.push('https://unknown.test'))
  assert.throws(() => r.register('oops', '//remote'))
})
test('日志只保留授权事件与数值；错误监听首开末关且不记录原始堆栈', async () => {
  const l = createLogger({ limit: 2, events: ['custom.ready'], now: () => 10 })
  l.info('sensitive free text', { secret: 'test', count: 2 })
  assert.deepEqual(l.getEntries()[0], { event: 'app.unknown', count: 2, level: 'info', at: 10 })
  let opens = 0,
    closes = 0,
    cb
  const saved = [],
    a = createAppErrors({
      log: l,
      host: {
        listen: (fn) => {
          opens++
          cb = fn
          return () => {
            closes++
          }
        },
      },
      save: (s) => saved.push(s),
    })
  const got = [],
    off = a.onError((v) => got.push(v)),
    off2 = a.onError(() => {
      throw Error('not logged')
    })
  cb('rejection')
  off()
  assert.equal(closes, 0)
  off2()
  off2()
  assert.equal(opens, 1)
  assert.equal(closes, 1)
  assert.equal(a.getCrashReport().kind, 'rejection')
  a.report('render')
  assert.equal(saved.length, 2)
  assert.equal(got.length, 1)
  assert.equal(l.getEntries().length, 2)
  assert.ok(!JSON.stringify(l.getEntries()).includes('sensitive'))
  a.clear()
  assert.equal(a.getCrashReport(), null)
})
