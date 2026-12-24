import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { permission } from '../src/system/permission/index.ts'
import { createAutomation } from '../src/automation/core.ts'

async function mockWx(runtime, run) {
  const env = process.env.TARO_ENV,
    old = globalThis.wx
  process.env.TARO_ENV = 'weapp'
  globalThis.wx = runtime
  try {
    return await run()
  } finally {
    if (env === undefined) delete process.env.TARO_ENV
    else process.env.TARO_ENV = env
    if (old === undefined) delete globalThis.wx
    else globalThis.wx = old
  }
}
test('权限批量只请求名称列表、去重、先校验并在首项拒绝停止', async () => {
  const granted = new Map(),
    calls = []
  const host = {
    getSetting: (o) => o.success({ authSetting: Object.fromEntries(granted) }),
    authorize: (o) => {
      calls.push(o.scope)
      granted.set(o.scope, o.scope !== 'scope.record')
      if (granted.get(o.scope)) o.success({})
      else o.fail({ errMsg: 'authorize:fail auth deny' })
    },
  }
  await mockWx(host, async () => {
    assert.equal((await permission.requestAll(['camera', 'invalid'])).reason, 'unsupported')
    assert.deepEqual(calls, [])
    const ok = await permission.requestAll(['camera', 'camera'])
    assert.equal(ok.value.camera.state, 'granted')
    assert.deepEqual(calls, ['scope.camera'])
    assert.equal(
      (await permission.requestAll(['camera', 'microphone', 'location'])).reason,
      'permission_denied',
    )
    assert.deepEqual(calls, ['scope.camera', 'scope.record'])
    const cancelled = new AbortController()
    cancelled.abort()
    assert.equal(
      (await permission.requestAll(['location'], { signal: cancelled.signal })).reason,
      'cancelled',
    )
    assert.deepEqual(calls, ['scope.camera', 'scope.record'])
  })
})
test('拒绝不自动跳设置；用户确认、实际返回复检再恢复；取消回调不弹', async () => {
  let allowed = false,
    open = 0,
    asked = 0
  const host = {
    getSetting: (o) => o.success({ authSetting: { 'scope.camera': allowed } }),
    authorize: () => assert.fail('禁止循环请求'),
    openSetting: (o) => {
      open++
      allowed = true
      o.success({ authSetting: { 'scope.camera': false } })
    },
  }
  await mockWx(host, async () => {
    assert.equal((await permission.ensure('camera')).reason, 'permission_denied')
    assert.equal((await permission.ensure('camera', { confirmSettings: () => false })).reason, 'cancelled')
    assert.equal(open, 0)
    assert.equal(
      (
        await permission.ensure('camera', {
          confirmSettings: async (name, state) => {
            asked++
            assert.equal(name, 'camera')
            assert.equal(state.state, 'denied')
            return true
          },
        })
      ).value.state,
      'granted',
    )
    assert.equal(open, 1)
    assert.equal(asked, 1)
  })
})
test('批量授权与单项/设置共享互斥；不因并发弹第二个窗口', async () => {
  let resolve,
    permissionState = false
  const host = {
    getSetting: (o) => o.success({ authSetting: permissionState ? { 'scope.camera': true } : {} }),
    authorize: (o) => {
      resolve = () => {
        permissionState = true
        o.success({})
      }
    },
    openSetting: () => assert.fail(),
  }
  await mockWx(host, async () => {
    const pending = permission.requestAll(['camera'])
    await tick()
    assert.equal((await permission.ensure('camera')).reason, 'unavailable')
    assert.equal((await permission.openSettings('camera')).reason, 'unavailable')
    resolve()
    assert.equal((await pending).value.camera.state, 'granted')
  })
})
function resolved(value) {
  return { ok: true, value }
}
function harness() {
  let state = 'foreground',
    listener
  const trace = []
  const a = createAutomation({
    lifecycle: {
      getState: () => resolved(state),
      onChange: (fn) => {
        listener = fn
        return resolved(() => {
          listener = undefined
        })
      },
    },
    openApp: async (id) => {
      trace.push('app:' + id)
      return resolved('presented')
    },
  })
  return {
    a,
    trace,
    go(next) {
      const previous = state
      state = next
      listener?.({ state, previous, resumed: false })
    },
    listening: () => Boolean(listener),
  }
}
test('应用内真实注册动作、坐标查找、文本选择及滚动/输入；只操作自己注册的控件', async () => {
  const { a, trace } = harness()
  const unregister = a.register({
    id: 'send-preview',
    text: '预览',
    bounds: () => ({ x: 5, y: 6, width: 10, height: 10 }),
    tap: () => trace.push('tap'),
    doubleTap: () => trace.push('double'),
    longPress: () => trace.push('long'),
    scroll: (delta) => trace.push(delta.y),
    swipe: (params) => trace.push(params.durationMs),
    input: (value) => trace.push(value),
  })
  assert.equal((await a.tap('send-preview')).reason, 'permission_denied')
  assert.equal((await a.enable({ confirm: () => false, onState: () => assert.fail() })).reason, 'cancelled')
  assert.equal(
    (await a.enable({ confirm: () => true, onState: (running) => trace.push(running) })).value,
    true,
  )
  assert.deepEqual((await a.find('预览')).value, [{ id: 'send-preview', text: '预览' }])
  for (const r of [
    await a.tap({ x: 6, y: 7 }),
    await a.tapText('预览'),
    await a.doubleTap('send-preview'),
    await a.longPress('send-preview'),
    await a.scroll('send-preview', { x: 0, y: 23 }),
    await a.swipe('send-preview', { x: 5, y: 7 }, { x: 9, y: 11 }, 80),
    await a.input('send-preview', 'demo'),
  ])
    assert.equal(r.ok, true)
  assert.equal((await a.tapText('未知系统确认')).reason, 'unavailable')
  assert.equal((await a.screenshot()).reason, 'unsupported')
  assert.deepEqual(trace, [true, 'tap', 'tap', 'double', 'long', 23, 80, 'demo'])
  unregister()
  assert.equal((await a.tap('send-preview')).reason, 'unavailable')
  a.stop()
  assert.equal(trace.at(-1), false)
})
test('取消会话、后台与处理中途停止，不继续操作，也不接管其他应用', async () => {
  const { a, trace, go, listening } = harness()
  let finish, signal
  a.register({
    id: 'view',
    tap: (_, s) => {
      signal = s
      return new Promise((r) => (finish = r))
    },
  })
  await a.enable({ confirm: () => true, onState: (v) => trace.push(v) })
  const wait = a.tap('view')
  await tick()
  assert.equal(signal.aborted, false)
  go('background')
  assert.equal(a.isEnabled(), false)
  assert.equal(listening(), false)
  assert.equal(signal.aborted, true)
  go('foreground')
  assert.equal((await a.enable({ confirm: () => true, onState: () => {} })).reason, 'unavailable')
  finish()
  assert.equal((await wait).reason, 'cancelled')
  assert.deepEqual(trace, [true, false])
  await a.enable({ confirm: () => true, onState: (v) => trace.push(v) })
  assert.equal((await a.openApp('declared')).value, 'presented')
  assert.equal(a.isEnabled(), false)
  assert.deepEqual(trace, [true, false, true, 'app:declared', false])
})
test('显式配置本应用导航与截图，返回自己的单文件，不越权截屏', async () => {
  const { a, trace } = harness()
  a.configure({
    back: () => trace.push('back'),
    home: () => trace.push('home'),
    screenshot: async () => ({ name: 'view.png', blob: new Blob(['synthetic']) }),
  })
  await a.enable({ confirm: () => true, onState: () => {} })
  assert.equal((await a.back()).ok, true)
  assert.equal((await a.home()).ok, true)
  assert.equal((await a.screenshot()).value.name, 'view.png')
  a.stop()
  assert.deepEqual(trace, ['back', 'home'])
})
test('默认设置确认必须由用户显式启用并确认；拒绝不打开设置', async () => {
  let popup = 0,
    open = 0,
    allow = false
  await mockWx(
    {
      getSetting: (o) => o.success({ authSetting: { 'scope.camera': false } }),
      showModal: (o) => {
        popup++
        assert.equal(o.confirmText, '去设置')
        o.success({ confirm: allow })
      },
      openSetting: (o) => {
        open++
        o.success({})
      },
    },
    async () => {
      assert.equal((await permission.ensure('camera')).reason, 'permission_denied')
      assert.equal(popup, 0)
      assert.equal((await permission.ensure('camera', { promptSettings: true })).reason, 'cancelled')
      assert.equal(open, 0)
      allow = true
      assert.equal((await permission.ensure('camera', { promptSettings: true })).reason, 'permission_denied')
      assert.equal(popup, 2)
      assert.equal(open, 1)
    },
  )
})
