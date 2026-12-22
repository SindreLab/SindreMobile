import test from 'node:test'
import assert from 'node:assert/strict'
import { bluetooth } from '../src/hardware/bluetooth/index.ts'
import { wechat } from '../src/platform/wechat.ts'

const ok = value => ({ ok: true, value })
const peer = 'fixture-device'
const target = { deviceId: peer, serviceId: '180D', characteristicId: '2A37' }
const bytes = value => new Uint8Array(value).buffer
const fail = (r, reason) => { assert.equal(r.ok, false); assert.equal(r.reason, reason); assert.ok(r.message) }
async function fixture(fn, platform = 'weapp') {
  const prior = process.env.TARO_ENV, wx = Object.getOwnPropertyDescriptor(globalThis,'wx')
  const values = new Set(), links = new Set(), calls = []
  const platformOK = opts => opts.success({})
  const emit = (value, patch = {}) => {
    for (const cb of [...values]) cb({ ...target, serviceId: '0000180d-0000-1000-8000-00805f9b34fb', value, ...patch })
  }
  const ended = (deviceId = peer) => { for (const cb of [...links]) cb({ deviceId, connected:false }) }
  const runtime = {
    getBluetoothAdapterState: opts => opts.success({ available:true, discovering:false }),
    onBLEConnectionStateChange: cb => links.add(cb),
    offBLEConnectionStateChange: cb => { assert.ok(links.delete(cb)) },
    createBLEConnection: opts => { calls.push('connect'); platformOK(opts) },
    closeBLEConnection: opts => { calls.push('disconnect'); platformOK(opts) },
    onBLECharacteristicValueChange: cb => { calls.push('on'); values.add(cb) },
    offBLECharacteristicValueChange: cb => { calls.push('off'); assert.ok(values.delete(cb)) },
    getBLEDeviceServices: opts => {
      calls.push('services')
      opts.success({services:[{ uuid:'180D', isPrimary:true, vendor:'TEST-PRIVATE-METADATA' }] })
    },
    getBLEDeviceCharacteristics: opts => {
      calls.push('characteristics')
      opts.success({characteristics:[{ uuid:'2A37', properties:{ read:true, write:1, notify:true, indicate:false, custom:'hidden' }}] })
    },
    readBLECharacteristicValue: opts => { calls.push('read'); emit(bytes([7,8])); platformOK(opts) },
    writeBLECharacteristicValue: opts => { calls.push('write'); platformOK(opts) },
    notifyBLECharacteristicValueChange: opts => { calls.push(opts.state ? 'enable':'disable'); platformOK(opts) },
  }
  process.env.TARO_ENV = platform
  Object.defineProperty(globalThis, 'wx', { value: runtime, configurable:true, writable:true })
  try { await fn({ runtime, calls, values, links, emit, ended, ready: () => bluetooth.connect(peer) }) }
  finally {
    if (prior === undefined) delete process.env.TARO_ENV
    else process.env.TARO_ENV = prior
    if (wx) Object.defineProperty(globalThis,'wx',wx)
    else delete globalThis.wx
  }
}
test('原生缺少 process 也返回未知宿主，而不是 ReferenceError', () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'process')
  let actual
  try {
    Object.defineProperty(globalThis, 'process', { configurable:true, value:undefined })
    actual = wechat()
  } finally { Object.defineProperty(globalThis, 'process', saved) }
  assert.deepEqual(actual, { platform:'UNKNOWN' })
})
test('H5 的 GATT 全部明确降级，没有访问伪造微信宿主', async () => {
  await fixture(async ({ calls }) => {
    fail(await bluetooth.getServices(peer), 'unsupported')
    fail(await bluetooth.getCharacteristics(target), 'unsupported')
    fail(await bluetooth.read(target), 'unsupported')
    fail(await bluetooth.write({ ...target, value:bytes([1]) }), 'unsupported')
    fail(await bluetooth.subscribe(target, () => assert.fail('H5 没有通知')), 'unsupported')
    assert.deepEqual(calls, [])
  }, 'h5')
})
test('BLE 发现只访问本 SDK 已连接的设备，只暴露约定字段', async () => {
  await fixture(async ({ ready, calls, runtime }) => {
    fail(await bluetooth.getServices(peer), 'unavailable')
    assert.deepEqual(calls, [])
    assert.equal((await ready()).ok, true)
    assert.deepEqual(await bluetooth.getServices(peer), ok([{ id:'180D', primary:true }]))
    assert.deepEqual(await bluetooth.getCharacteristics(target),
      ok([{ id:'2A37', read:true, write:false, notify:true, indicate:false }]))
    fail(await bluetooth.getServices('other-peer'), 'unavailable')
    runtime.getBLEDeviceServices = opts => opts.success({ services:[{ uuid:'invalid' }] })
    fail(await bluetooth.getServices(peer), 'execution_failed')
    assert.deepEqual(calls, ['connect','services','characteristics'])
  })
})
test('读取等待平台确认和目标三元组，正确匹配短/长 UUID，忽略他处回调', async () => {
  await fixture(async ({ ready, runtime, emit, values }) => {
    await ready()
    runtime.readBLECharacteristicValue = opts => {
      emit(bytes([1]), { deviceId:'other-device' })
      emit(bytes([2]), { serviceId:'180F' })
      emit(bytes([3]), { characteristicId:'2A19' })
      const value = new Uint8Array([8,9])
      emit(value.buffer,{ characteristicId:'00002a37-0000-1000-8000-00805F9B34FB' })
      value[0] = 99
      queueMicrotask(() => opts.success({}))
    }
    const got = await bluetooth.read(target)
    assert.equal(got.ok,true)
    assert.deepEqual([...new Uint8Array(got.value)],[8,9])
    assert.equal(values.size,0)
  })
})
test('读取收到数据但宿主拒绝，不能误报成功；二进制字段异常不伪造数据', async () => {
  await fixture(async ({ ready, runtime, emit, values }) => {
    await ready()
    runtime.readBLECharacteristicValue = opts => { emit(bytes([2])); opts.fail({errCode:10008}) }
    fail(await bluetooth.read(target),'execution_failed')
    runtime.readBLECharacteristicValue = opts => { opts.success({}); emit('fake-text') }
    fail(await bluetooth.read(target),'execution_failed')
    assert.equal(values.size,0)
  })
})
test('读取只收到调用确认时超时；迟到值不会吃进下一轮，同 tuple 重连后可读', async () => {
  await fixture(async ({ ready, runtime, emit, values }) => {
    await ready()
    const read = runtime.readBLECharacteristicValue
    let attempts=0
    runtime.readBLECharacteristicValue = opts => { attempts++; opts.success({}) }
    fail(await bluetooth.read({ ...target, timeoutMs:20 }),'unavailable')
    assert.equal(values.size,0)
    emit(bytes([99]))
    fail(await bluetooth.read(target),'unavailable')
    assert.equal(attempts,1)
    assert.equal((await bluetooth.disconnect(peer)).ok,true)
    assert.equal((await ready()).ok,true)
    runtime.readBLECharacteristicValue = read
    assert.equal((await bluetooth.read(target)).ok,true)
  })
})
test('读取取消与掉线及时清理，只影响当前已选设备', async () => {
  await fixture(async ({ ready, runtime, values, emit, ended }) => {
    await ready()
    const cancel = new AbortController()
    runtime.readBLECharacteristicValue = opts => { opts.success({}); cancel.abort() }
    fail(await bluetooth.read({ ...target, signal:cancel.signal }),'cancelled')
    assert.equal(values.size,0)
    const otherTarget = { ...target, characteristicId:'2A38' }
    runtime.readBLECharacteristicValue = opts => {
      opts.success({})
      queueMicrotask(() => ended())
    }
    fail(await bluetooth.read({ ...otherTarget, timeoutMs:200 }),'unavailable')
    emit(bytes([88]),otherTarget)
    assert.equal(values.size,0)
  })
})
test('写入只提交精确的字节视图一次，不分包或自动重试，确认不冒充设备业务 ACK', async () => {
  await fixture(async ({ ready, runtime }) => {
    await ready()
    let calls=0
    runtime.writeBLECharacteristicValue = opts => {
      calls++; assert.equal(opts.deviceId,peer); assert.equal(opts.writeType,'writeNoResponse')
      assert.deepEqual([...new Uint8Array(opts.value)],[4,5]); opts.success({})
    }
    const value = new Uint8Array([93,4,5,99]).subarray(1,3)
    assert.deepEqual(await bluetooth.write({ ...target, value, writeType:'writeNoResponse' }),ok({ acceptedBytes:2 }))
    assert.equal(calls,1)
    runtime.writeBLECharacteristicValue = opts => { calls++; opts.fail({errCode:10008}) }
    fail(await bluetooth.write({ ...target, value }),'execution_failed')
    assert.equal(calls,2)
  })
})
test('订阅只有在宿主同意后才分发匹配值；同特征不可用读回调冒充值', async () => {
  await fixture(async ({ ready, runtime, emit, values, calls }) => {
    await ready()
    const seen=[]
    const instant=runtime.notifyBLECharacteristicValueChange
    runtime.notifyBLECharacteristicValueChange=opts=>{
      if(opts.state){emit(bytes([5]));assert.deepEqual(seen,[])}
      instant(opts)
    }
    const subscription = await bluetooth.subscribe(target, value => seen.push(...new Uint8Array(value)))
    assert.equal(subscription.ok,true)
    emit(bytes([97]),{characteristicId:'2A19'})
    emit(bytes([6]))
    assert.deepEqual(seen,[5,6])
    fail(await bluetooth.read(target),'unavailable')
    assert.equal(calls.filter(v=>v==='read').length,0)
    assert.deepEqual(await subscription.value.unsubscribe(),ok(undefined))
    assert.deepEqual(await subscription.value.unsubscribe(),ok(undefined))
    emit(bytes([7])); assert.deepEqual(seen,[5,6])
    assert.equal(values.size,0)
    assert.equal(calls.filter(v=>v==='disable').length,1)
  })
})
test('停止通知失败仍先停本地回调；保留显式重试，不开重复订阅', async () => {
  await fixture(async ({ready,runtime,emit,values}) => {
    await ready()
    let rejectDisable = true
    runtime.notifyBLECharacteristicValueChange = opts => {
      if(!opts.state&&rejectDisable) opts.fail({errCode:10008})
      else opts.success({})
    }
    const seen=[]
    const sub=await bluetooth.subscribe(target, value=>seen.push(...new Uint8Array(value)))
    fail(await sub.value.unsubscribe(),'execution_failed')
    assert.equal(values.size,0)
    emit(bytes([33])); assert.deepEqual(seen,[])
    fail(await bluetooth.subscribe(target,()=>{}),'unavailable')
    rejectDisable=false
    assert.deepEqual(await sub.value.unsubscribe(),ok(undefined))
    assert.equal((await bluetooth.subscribe(target,()=>{})).ok,true)
  })
})
test('取消通知与设备掉线各清理自己的监听，无旧句柄误停新链接', async () => {
  await fixture(async ({ready,runtime,ended,emit,values,calls}) => {
    await ready()
    const signal = new AbortController()
    const seen=[]
    assert.equal((await bluetooth.subscribe({...target,signal:signal.signal}, v=>seen.push(...new Uint8Array(v)))).ok,true)
    signal.abort()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(values.size,0)
    const previous = await bluetooth.subscribe(target, () => assert.fail('掉线后不分发'))
    ended()
    assert.equal(values.size,0)
    const disabled = calls.filter(call=>call==='disable').length
    // #6 的后台回收要等该回调已收起后才可重新取得会话。
    await new Promise(resolve => setImmediate(resolve))
    assert.equal((await ready()).ok,true)
    const current = await bluetooth.subscribe(target,()=>{})
    assert.equal(values.size,1)
    await previous.value.unsubscribe()
    assert.equal(values.size,1)
    assert.equal(calls.filter(call=>call==='disable').length,disabled)
    emit(bytes([34]))
    assert.deepEqual(seen,[])
    assert.equal((await bluetooth.disconnect(peer)).ok,true)
    assert.equal(values.size,0)
    assert.equal((await current.value.unsubscribe()).ok,true)
    assert.equal(calls.filter(call=>call==='disable').length,disabled)
  })
})
test('订阅启用取消后隔离残留事件，迟到平台回调不冒充成功', async () => {
  await fixture(async ({ready,runtime,emit,values}) => {
    await ready()
    const cancel = new AbortController()
    let late
    runtime.notifyBLECharacteristicValueChange = opts => {
      if (opts.state) { late = opts.success; cancel.abort() }
      else opts.success({})
    }
    fail(await bluetooth.subscribe({ ...target, signal:cancel.signal },()=>assert.fail('取消后不得分发')),'cancelled')
    late({})
    emit(bytes([99]))
    fail(await bluetooth.subscribe(target,()=>{}),'unavailable')
    assert.equal(values.size,0)
  })
})
