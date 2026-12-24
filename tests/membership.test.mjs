import test from 'node:test'
import assert from 'node:assert/strict'
import { createMembership } from '../src/membership/index.ts'
const base = {
  tier: 'Studio',
  state: 'active',
  serverTime: '2026-01-01T12:00:00Z',
  validUntil: '2026-02-01T12:00:00Z',
  features: ['file.upload', 'file.upload'],
}
const quote = {
  reference: 'q1',
  planId: 'month',
  title: '演示计划',
  channel: 'custom',
  amountMinor: 1200,
  currency: 'CNY',
  billingPeriod: '一个月',
  autoRenew: false,
  cancelGuide: '不自动续订',
  serverTime: base.serverTime,
  validUntil: base.validUntil,
}
test('每次从服务端读取；到期或访客不保留此前额度，离线不伪造 active', async () => {
  let s = base,
    n = 0
  const m = createMembership({
    status: async () => {
      n++
      if (!s) throw Error('offline')
      return s
    },
  })
  assert.ok(await m.hasAccess('file.upload'))
  assert.deepEqual((await m.getStatus()).features, ['file.upload'])
  s = { ...base, validUntil: base.serverTime }
  assert.equal(await m.isActive(), false)
  assert.equal(await m.hasAccess('file.upload'), false)
  s = { ...base, state: 'guest' }
  assert.equal(await m.hasAccess('file.upload'), false)
  s = null
  await assert.rejects(m.getStatus())
  assert.equal(n, 6)
})
test('无已选渠道、报价错配与用户拒绝都不会弹出支付；无外部请求', async () => {
  let opened = 0,
    selection = quote
  const s = {
    status: async () => base,
    quote: async () => selection,
    order: async () => ({ reference: 'q1', state: 'paid' }),
  }
  const present = {
    channel: 'custom',
    present: async () => {
      opened++
    },
  }
  const m = createMembership(s, present),
    go = (channel, confirm) => m.checkout({ planId: 'month', channel, confirm })
  await assert.rejects(go('alipay', () => true))
  assert.equal((await go('custom', () => false)).state, 'cancelled')
  selection = { ...quote, amountMinor: -1 }
  await assert.rejects(go('custom', () => true))
  assert.equal(opened, 0)
})
test('演示渠道回调不是付款：处理中/回执丢失不重开；退款由服务器确认（无实付）', async () => {
  let serverState = 'pending',
    opened = 0
  const m = createMembership(
    {
      status: async () => base,
      quote: async () => quote,
      order: async (ref) => {
        if (!serverState) throw Error('offline')
        return { reference: ref, state: serverState }
      },
    },
    {
      channel: 'custom',
      present: async () => {
        opened++
        throw Error('interrupted')
      },
    },
  )
  const buy = () =>
    m.checkout({
      planId: 'month',
      channel: 'custom',
      confirm: async (data) => {
        assert.equal(data.amountMinor, 1200)
        assert.equal(data.autoRenew, false)
        return true
      },
    })
  assert.equal((await buy()).state, 'pending')
  assert.equal(m.getPendingReference(), 'q1')
  await assert.rejects(buy())
  serverState = null
  await assert.rejects(m.getOrder('q1'))
  assert.equal(opened, 1)
  serverState = 'refunded'
  assert.equal((await m.getOrder('q1')).state, 'refunded')
  assert.equal(m.getPendingReference(), null)
  assert.equal(opened, 1)
})

test('认证只在服务端 me 成功后成立；撤销失败不假报成功；迟到登录不会复活旧用户', async () => {
  const { createAccount } = await import('../src/membership/account.ts')
  let unlock,
    rejected = false
  const revoked = []
  const account = createAccount({
    login: async (n) => 'opaque-session-id-' + n,
    me: async (t) => {
      if (t.endsWith('pending')) await new Promise((r) => (unlock = r))
      return { id: t.split('-').at(-1), displayName: '示例' }
    },
    revoke: async (t) => {
      revoked.push(t)
      if (rejected) throw Error('unavailable')
    },
  })
  const stale = account.login('pending')
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(account.get().state, 'anonymous')
  await account.logout()
  unlock()
  await assert.rejects(stale)
  assert.equal(account.get().state, 'anonymous')
  assert.deepEqual(revoked, ['opaque-session-id-pending'])
  await account.login('fresh')
  assert.equal(account.get().user.id, 'fresh')
  assert.ok(!JSON.stringify(account.get()).includes('opaque-session'))
  rejected = true
  assert.deepEqual(await account.logout(), { localCleared: true, serverRevoked: false })
  assert.equal(account.get().state, 'anonymous')
  assert.throws(() => account.requestReset('synthetic'))
  assert.throws(() => account.register('synthetic'))
})

test('切换账户后立即使旧权益读取失效，且仅通知仍在订阅的界面', async () => {
  let finish
  const s = createMembership({ status: () => new Promise((r) => (finish = r)) })
  let called = 0
  const off = s.subscribe(() => called++),
    pending = s.getStatus()
  s.invalidate()
  off()
  s.invalidate()
  assert.equal(called, 1)
  assert.equal(s.getRevision(), 2)
  finish({
    tier: '客人',
    state: 'guest',
    serverTime: '2026-12-01T00:00:00Z',
    validUntil: null,
    features: [],
  })
  await assert.rejects(pending, /已变更/)
})

test('微信仅传服务端签好的本单字段给明确选择的宿主，收银回调不能替服务端开权益（没有商户或实付）', async () => {
  const { createWechatPaymentPresenter } = await import('../src/membership/wechat.ts')
  const calls = []
  const ticket = {
    reference: 'order-fixture',
    timeStamp: '1800000000',
    nonceStr: 'n1',
    package: 'prepay_id=fixture',
    signType: 'RSA',
    paySign: 'c3ludGhldGlj',
    ignored: 'not-forwarded',
  }
  const h = createWechatPaymentPresenter({
    getTicket: async () => ticket,
    host: {
      requestPayment(o) {
        calls.push(o)
        o.success()
      },
    },
  })
  await assert.rejects(h.present('wrong-reference'))
  assert.deepEqual(calls, [])
  await h.present('order-fixture')
  assert.equal(calls.length, 1)
  assert.deepEqual(Object.keys(calls[0]).sort(), [
    'fail',
    'nonceStr',
    'package',
    'paySign',
    'signType',
    'success',
    'timeStamp',
  ])
  const bad = createWechatPaymentPresenter({
    getTicket: async () => ({ ...ticket, signType: 'none' }),
    host: {
      requestPayment() {
        throw Error('must not call')
      },
    },
  })
  await assert.rejects(bad.present('order-fixture'), /参数无效/)
})


test('切换账号时，旧报价不得打开收银台，旧回执和待核对编号不得进入新账号', async () => {
  let finishConfirm, finishUI, enterUI, opened=0
  const atUI=new Promise(r=>enterUI=r)
  const m=createMembership({status:async()=>base,quote:async()=>quote,order:async()=>({reference:'q1',state:'pending'})},
    {channel:'custom',present:async()=>{opened++;enterUI();await new Promise(r=>finishUI=r)}})
  const start=confirm=>m.checkout({planId:'month',channel:'custom',confirm})
  const pending=start(()=>new Promise(r=>finishConfirm=r));await Promise.resolve()
  m.invalidate();finishConfirm(true);await assert.rejects(pending,/已变更/);assert.equal(opened,0)
  const old=start(()=>true);await atUI;assert.equal(m.getPendingReference(),'q1')
  m.invalidate();assert.equal(m.getPendingReference(),null);finishUI()
  await assert.rejects(old,/已变更/);assert.equal(opened,1);assert.equal(m.getPendingReference(),null)
})
