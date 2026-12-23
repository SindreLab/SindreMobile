import test from 'node:test'
import assert from 'node:assert/strict'
import { wifi } from '../src/hardware/wifi/index.ts'
import { bluetooth } from '../src/hardware/bluetooth/index.ts'
import { permission } from '../src/system/permission/index.ts'

const ok = value => ({ ok: true, value })
const fail = (result, reason) => {
  assert.equal(result.ok, false)
  assert.equal(result.reason, reason)
  assert.ok(result.message.length)
}
const reply = value => opts => opts.success(value)
const reject = (errCode, errMsg = '') => opts => opts.fail({ errCode, errMsg })
async function simulated(runtime, run, platform = 'weapp') {
  const previous = process.env.TARO_ENV, original = Object.getOwnPropertyDescriptor(globalThis, 'wx')
  process.env.TARO_ENV = platform
  Object.defineProperty(globalThis, 'wx', { value: runtime, configurable: true, writable: true })
  try { await run() } finally {
    if (previous === undefined) delete process.env.TARO_ENV
    else process.env.TARO_ENV = previous
    if (original) Object.defineProperty(globalThis, 'wx', original)
    else delete globalThis.wx
  }
}

test('H5/未知构建即使注入 wx，也不碰 Wi-Fi、蓝牙或权限宿主', async () => {
  let touched = 0
  const instance = new Proxy({}, { get() { touched++; return reply({}) } })
  for (const platform of ['h5', 'other']) await simulated(instance, async () => {
    fail(await wifi.getConnected(), 'unsupported')
    fail(await wifi.connect('TEST', 'test-only'), 'unsupported')
    fail(await bluetooth.scan(), 'unsupported')
    fail(await bluetooth.connect('test-device'), 'unsupported')
    fail(await permission.ensure('camera'), 'unsupported')
    fail(await permission.openSettings('bluetooth'), 'unsupported')
  }, platform)
  assert.equal(touched, 0)
})
test('Wi-Fi 只回传 SSID、区分大小写，不停止别的代码持有的模块', async () => {
  let cleanup = 0, checked = 0
  await simulated({
    getConnectedWifi(options) {
      assert.equal(options.partialInfo, true); checked++
      options.success({ wifi: { SSID: 'Test Wifi', BSSID: 'redacted', signalStrength: 80 } })
    },
    stopWifi(opts) { cleanup++; opts.success({}) },
  }, async () => {
    assert.deepEqual(await wifi.getConnected(), ok({ ssid: 'Test Wifi' }))
    assert.deepEqual(await wifi.isConnected('Test Wifi'), ok(true))
    assert.deepEqual(await wifi.isConnected('test wifi'), ok(false))
  })
  assert.equal(checked, 3); assert.equal(cleanup, 0)
})
test('只有确认 Wi-Fi 开关关闭时才返回未连接；空 SSID 不能包装成 false', async () => {
  await simulated({ getSystemSetting: () => ({ wifiEnabled: false }), getConnectedWifi() { assert.fail('关闭时不得读设备数据') } }, async () => {
    assert.deepEqual(await wifi.getConnected(), ok(null))
    assert.deepEqual(await wifi.isConnected('Test'), ok(false))
  })
  await simulated({ getConnectedWifi: reply({ wifi: {} }) }, async () => {
    fail(await wifi.getConnected(), 'unavailable')
    fail(await wifi.isConnected('Test'), 'unavailable')
  })
})
test('仅在官方未初始化时启动模块，用完后关闭', async () => {
  const calls = []
  let started = false
  await simulated({
    getConnectedWifi(opts) { calls.push('read'); (started ? reply({ wifi: { SSID: 'TEST' } }) : reject(12000))(opts) },
    startWifi(opts) { calls.push('start'); started = true; opts.success({}) },
    stopWifi(opts) { calls.push('stop'); started = false; opts.success({}) },
  }, async () => assert.deepEqual(await wifi.isConnected('TEST'), ok(true)))
  assert.deepEqual(calls, ['read', 'start', 'read', 'stop'])
})
test('Wi-Fi 只在明确调用时连接，平台接收配置后仍要求 SSID 复核', async () => {
  const calls = []
  let connected = 'Different'
  const runtime = {
    getConnectedWifi(opts) { calls.push('read'); opts.success({ wifi: { SSID: connected } }) },
    connectWifi(opts) {
      calls.push('connect'); assert.equal(opts.SSID, 'Chosen'); assert.equal(opts.password, 'ONLY-TEST-PASSWORD')
      connected = 'Chosen'; opts.success({})
    },
  }
  await simulated(runtime, async () => {
    assert.deepEqual(calls, [])
    assert.deepEqual(await wifi.connect('Chosen', 'ONLY-TEST-PASSWORD'), ok({ ssid: 'Chosen' }))
    assert.deepEqual(await wifi.connect('Chosen', 'ONLY-TEST-PASSWORD'), ok({ ssid: 'Chosen' }))
  })
  assert.deepEqual(calls, ['read', 'connect', 'read', 'read'])
})
test('Wi-Fi 已发起但系统未换到目标时不能声称已连接', async () => {
  await simulated({ getConnectedWifi: reply({ wifi: { SSID: 'Wrong' } }), connectWifi: reply({}) }, async () => {
    fail(await wifi.connect('Chosen', ''), 'unavailable')
  })
})
test('Wi-Fi 拒绝/密码错误/配置受限有区别，日志不含密码、SSID或底层内容', async () => {
  const saved = console.warn; const warnings = []
  console.warn = (...args) => warnings.push(args)
  try {
    for (const [code, reason] of [[12007, 'permission_denied'], [12002, 'execution_failed'], [12009, 'unavailable']]) {
      const runtime = { getConnectedWifi: reply({ wifi: { SSID: 'Synthetic-SSID' } }),
        connectWifi: reject(code, 'Synthetic-SSID TEST-PASSWORD NATIVE-ERROR-TEXT') }
      await simulated(runtime, async () => fail(await wifi.connect('Chosen', 'TEST-PASSWORD'), reason))
    }
    const raw = JSON.stringify(warnings)
    assert.doesNotMatch(raw, /Synthetic-SSID|Chosen|TEST-PASSWORD|NATIVE-ERROR-TEXT/)
  } finally { console.warn = saved }
})
test('无通用 Wi-Fi 设置直达时明确指导手动入口，不误打开其他设置', async () => {
  const denied = () => assert.fail('不得触发其他设置、默认连接或尝试代替用户')
  await simulated({ openSetting: denied, openAppAuthorizeSetting: denied, connectWifi: denied }, async () => {
    const result = await wifi.openSettings()
    fail(result, 'unsupported'); assert.match(result.message, /设备设置/)
  })
})
test('Wi-Fi 已知授权拒绝不发起连接；关闭模块失败不能盖掉原原因', async () => {
  let started = false
  await simulated({
    getConnectedWifi(opts) { (started ? reject(12007) : reject(12000))(opts) },
    startWifi(opts) { started = true; opts.success({}) },
    stopWifi: reject(12010, 'TEST-CLEANUP-PAYLOAD'),
    connectWifi() { assert.fail('授权拒绝后不能重新调用配置') },
  }, async () => fail(await wifi.connect('Chosen', 'ONLY-TEST'), 'permission_denied'))
})
function radio({ open = false, discovering = false } = {}) {
  const calls = [], seen = new Set(), links = new Set()
  const runtime = {
    getBluetoothAdapterState(opts) { calls.push('state'); (open ? reply({ available: true, discovering }) : reject(10000))(opts) },
    openBluetoothAdapter(opts) { calls.push('open'); open = true; opts.success({}) },
    closeBluetoothAdapter(opts) { calls.push('close'); open = false; opts.success({}) },
    onBluetoothDeviceFound(fn) { calls.push('on'); seen.add(fn) },
    offBluetoothDeviceFound(fn) { calls.push('off'); assert.ok(seen.delete(fn)) },
    startBluetoothDevicesDiscovery(opts) {
      calls.push('scan')
      discovering = true
      for (const fn of seen) {
        fn({ devices: [
          { deviceId: 'sim-device', name: 'first', RSSI: -54, advertisData: [1, 2] },
          { deviceId: 'sim-device', localName: 'chosen', RSSI: -47 },
          { deviceId: 'other-sim-device', name: 'other' },
        ] })
      }
      opts.success({})
    },
    stopBluetoothDevicesDiscovery(opts) { calls.push('stop'); discovering = false; opts.success({}) },
    onBLEConnectionStateChange(fn) { calls.push('link-on'); links.add(fn) },
    offBLEConnectionStateChange(fn) { calls.push('link-off'); assert.ok(links.delete(fn)) },
    createBLEConnection(opts) { calls.push('connect:' + opts.deviceId); opts.success({}) },
    closeBLEConnection(opts) { calls.push('disconnect:' + opts.deviceId); opts.success({}) },
  }
  return { runtime, calls, seen, links }
}
test('BLE 当前扫描去重，过滤多余信息，解绑自身回调并释放自开的模块', async () => {
  const { runtime, calls, seen } = radio()
  await simulated(runtime, async () => {
    assert.deepEqual(await bluetooth.scan({ durationMs: 2, services: ['180D'] }),
      ok([{ id: 'sim-device', name: 'chosen', rssi: -47 }, { id: 'other-sim-device', name: 'other' }]))
  })
  assert.deepEqual(calls, ['state','open','state','on','scan','off','stop','close'])
  assert.equal(seen.size, 0)
})
test('BLE 已有外部扫描时不接管、不结束其扫描', async () => {
  const { runtime, calls } = radio({ open: true, discovering: true })
  await simulated(runtime, async () => fail(await bluetooth.scan({ durationMs: 1 }), 'unavailable'))
  assert.deepEqual(calls, ['state'])
})
test('BLE 预取消不调用宿主，扫描中取消仍清理', async () => {
  const { runtime, calls, seen } = radio()
  const abort = new AbortController()
  await simulated(runtime, async () => {
    fail(await bluetooth.scan({ signal: AbortSignal.abort() }), 'cancelled')
    assert.deepEqual(calls, [])
    const start = runtime.startBluetoothDevicesDiscovery
    runtime.startBluetoothDevicesDiscovery = opts => { start(opts); queueMicrotask(() => abort.abort()) }
    fail(await bluetooth.scan({ signal: abort.signal }), 'cancelled')
  })
  assert.deepEqual(calls.slice(-3), ['off','stop','close'])
  assert.equal(seen.size, 0)
})
test('BLE 设备关闭和 OS 拒绝授权都不打开适配器', async () => {
  for (const [kind, reason] of [['disabled', 'unavailable'], ['deny','permission_denied']]) {
    const { runtime, calls } = radio()
    if (kind === 'disabled') runtime.getSystemSetting = () => ({ bluetoothEnabled: false })
    else runtime.getAppAuthorizeSetting = () => ({ bluetoothAuthorized: 'denied' })
    await simulated(runtime, async () => fail(await bluetooth.scan({ durationMs: 1 }), reason))
    assert.deepEqual(calls, [])
  }
})
test('BLE 只连接给定目标，不请求系统配对、不抢断外部连接', async () => {
  const { runtime, calls, links } = radio({ open: true })
  runtime.makeBluetoothPair = () => assert.fail('不能把 GATT 连接冒充配对')
  await simulated(runtime, async () => {
    fail(await bluetooth.disconnect('other'), 'unavailable')
    assert.deepEqual(await bluetooth.connect('picked'), ok({ id: 'picked' }))
    fail(await bluetooth.connect('picked'), 'unavailable')
    assert.deepEqual(await bluetooth.disconnect('picked'), ok({ id: 'picked' }))
    fail(await bluetooth.disconnect('picked'), 'unavailable')
  })
  assert.deepEqual(calls, ['state','link-on','connect:picked','disconnect:picked','link-off'])
  assert.equal(links.size, 0)
})
test('BLE 系统报告连接丢失时回收已持有的适配器和监听', async () => {
  const { runtime, calls, links } = radio()
  await simulated(runtime, async () => {
    assert.deepEqual(await bluetooth.connect('picked'), ok({ id: 'picked' }))
    for (const cb of links) cb({ deviceId: 'unrelated', connected: false })
    assert.equal(links.size, 1)
    for (const cb of links) cb({ deviceId: 'picked', connected: false })
    await new Promise(resolve => setImmediate(resolve))
    fail(await bluetooth.disconnect('picked'), 'unavailable')
  })
  assert.deepEqual(calls.slice(-2), ['link-off','close'])
})
test('蓝牙扫描缺清理接口时不启动，原生不支持不会坠入假成功', async () => {
  const { runtime, calls } = radio()
  delete runtime.offBluetoothDeviceFound
  await simulated(runtime, async () => fail(await bluetooth.scan(), 'unsupported'))
  assert.deepEqual(calls, [])
  const fixture = radio()
  fixture.runtime.getBluetoothAdapterState = reject(10009)
  await simulated(fixture.runtime, async () => fail(await bluetooth.scan(), 'unsupported'))
})
test('授权读状态只读，区分系统拒绝、小程序拒绝和尚未询问', async () => {
  const runtime = { getSetting: reply({ authSetting: { 'scope.camera': false, 'scope.record': true } }),
    getAppAuthorizeSetting: () => ({ locationAuthorized: 'denied' }),
    authorize() { assert.fail('读取状态不得弹授权') },
  }
  await simulated(runtime, async () => {
    assert.deepEqual(await permission.getStatus('camera'), ok({ state: 'denied', source: 'mini_program', next: 'open_settings' }))
    assert.deepEqual(await permission.getStatus('microphone'), ok({ state: 'granted', source: 'mini_program', next: 'none' }))
    assert.deepEqual(await permission.getStatus('location'), ok({ state: 'denied', source: 'system', next: 'open_settings' }))
    assert.deepEqual(await permission.getStatus('bluetooth'), ok({ state: 'unknown', source: 'system', next: 'manual' }))
  })
})
test('授权 ensure 只请求任务对应的 scope；已有授权不重复，拒绝不自动跳设置', async () => {
  let permitted
  const scopes = []
  const runtime = {
    getSetting(opts) { opts.success({ authSetting: { 'scope.record': permitted, 'scope.camera': false } }) },
    authorize(opts) { scopes.push(opts.scope); permitted = true; opts.success({}) },
    openSetting() { assert.fail('不应自动打开设置') },
  }
  await simulated(runtime, async () => {
    assert.equal((await permission.ensure('microphone')).value.state, 'granted')
    assert.equal((await permission.ensure('microphone')).value.state, 'granted')
    fail(await permission.ensure('camera'), 'permission_denied')
    fail(await permission.request('bluetooth'), 'unsupported')
    fail(await permission.request('not-a-supported-scope'), 'unsupported')
  })
  assert.deepEqual(scopes, ['scope.record'])
})
test('重复的人为请求不会同时弹两个授权；取消和系统拒绝分开', async () => {
  let finish, calls = 0
  await simulated({ getSetting: reply({ authSetting: {} }), authorize(opts) { calls++; finish = opts.fail } }, async () => {
    const pending = permission.request('camera')
    fail(await permission.ensure('camera'), 'unavailable')
    await new Promise(resolve => setImmediate(resolve))
    finish?.({ errMsg: 'authorize:fail cancel' })
    fail(await pending, 'cancelled')
    assert.equal(calls, 1)
  })
})
test('小程序设置返回重新读取，而不相信过期的弹窗返回值', async () => {
  await simulated({ openSetting: reply({ authSetting: { 'scope.camera': true } }),
    getSetting: reply({ authSetting: { 'scope.camera': false } }) }, async () => {
    assert.deepEqual(await permission.openSettings('camera'), ok({ state: 'denied', source: 'mini_program', next: 'open_settings' }))
  })
})
test('系统设置返回要求真实前后台顺序；随后重新查询并移除两个监听', async () => {
  const hides = new Set(), shows = new Set()
  let checks = 0, auth = 'denied'
  const runtime = {
    onAppHide: fn => hides.add(fn), offAppHide: fn => hides.delete(fn),
    onAppShow: fn => shows.add(fn), offAppShow: fn => shows.delete(fn),
    openAppAuthorizeSetting: reply({}), getAppAuthorizeSetting() { checks++; return { bluetoothAuthorized: auth } },
  }
  await simulated(runtime, async () => {
    const pending = permission.openSettings('bluetooth', { timeoutMs: 300 })
    await new Promise(resolve => setImmediate(resolve))
    for (const show of shows) show()
    assert.equal(checks, 0)
    for (const hide of hides) hide()
    auth = 'authorized'
    for (const show of shows) show()
    assert.deepEqual(await pending, ok({ state: 'granted', source: 'system', next: 'none' }))
    assert.equal(checks, 1); assert.equal(hides.size, 0); assert.equal(shows.size, 0)
  })
})
test('系统设置取消不声明授权，不遗留前后台监听', async () => {
  const hides = new Set(), shows = new Set(), cancel = new AbortController()
  await simulated({
    onAppHide: fn => hides.add(fn), offAppHide: fn => hides.delete(fn),
    onAppShow: fn => shows.add(fn), offAppShow: fn => shows.delete(fn),
    openAppAuthorizeSetting: reply({}), getAppAuthorizeSetting() { assert.fail('取消时不得读系统') },
  }, async () => {
    const pending = permission.openSettings('bluetooth', { signal: cancel.signal })
    cancel.abort()
    fail(await pending, 'cancelled')
    assert.equal(hides.size, 0); assert.equal(shows.size, 0)
  })
})
test('BLE 连接被取消且宿主迟到时，只清理调用者指定的连接', async () => {
  const { runtime, calls, links } = radio({ open: true })
  let late
  const stop = new AbortController()
  runtime.createBLEConnection = opts => { calls.push('start:'+opts.deviceId); late = opts.success; stop.abort() }
  await simulated(runtime, async () => {
    fail(await bluetooth.connect('fixture-device', { signal: stop.signal }), 'cancelled')
    late({})
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(links.size, 0)
    assert.deepEqual(calls.filter(call => call.startsWith('disconnect:')), ['disconnect:fixture-device','disconnect:fixture-device'])
  })
})
test('授权数据异常或授权回调无复核结果都不能进入已授权', async () => {
  let attempts = 0
  const runtime = { getSetting: reply({ authSetting: { 'scope.record': 'redacted' } }),
    authorize(opts) { attempts++; opts.success({}) } }
  await simulated(runtime, async () => {
    fail(await permission.ensure('microphone'), 'execution_failed')
    assert.equal(attempts, 0)
    runtime.getSetting = reply({ authSetting: {} })
    fail(await permission.ensure('microphone'), 'unavailable')
    assert.equal(attempts, 1)
  })
})
