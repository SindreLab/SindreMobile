import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { createCameraMedia } from '../src/hardware/camera/access.ts'
import { createExpoCameraDriver } from '../src/hardware/camera/expo-driver.ts'
import { taroCamera } from '../src/hardware/camera/taro.ts'

const grant = { granted: true, canAskAgain: true }
const picker = () => ({
  getCameraPermissionsAsync: async () => grant,
  requestCameraPermissionsAsync: () => assert.fail(),
  launchCameraAsync: () => assert.fail(),
  launchImageLibraryAsync: async () => ({
    canceled: false,
    assets: [{ uri: 'file:///tmp/test.png', type: 'image' }],
  }),
})
test('相册只打开一张本地文件、限制码制，未接解码及 iOS 非 QR 不打开图库', async () => {
  const calls = []
  const p = picker()
  p.getCameraPermissionsAsync = () => assert.fail('相册不需要相机权限')
  const h = createExpoCameraDriver(
    p,
    () => {},
    () => true,
    async (uri, kind) => {
      calls.push([uri, kind])
      return [{ type: 'qr', data: 'local-ok' }]
    },
    false,
  )
  const { camera } = createCameraMedia('IOS', () => h.driver)
  assert.equal((await camera.scanAlbum('barcode')).reason, 'unsupported')
  assert.deepEqual(calls, [])
  assert.deepEqual(await camera.scanAlbum(), { ok: true, value: 'local-ok' })
  assert.deepEqual(calls, [['file:///tmp/test.png', 'qr']])
  for (const values of [
    [],
    [{ type: 'barcode', data: 'wrong' }],
    [
      { type: 'qr', data: 'a' },
      { type: 'qr', data: 'b' },
    ],
  ]) {
    const a = createExpoCameraDriver(
      p,
      () => {},
      () => true,
      async () => values,
    )
    assert.equal((await createCameraMedia('TEST', () => a.driver).camera.scanAlbum()).reason, 'unavailable')
  }
})
test('连续识码去重、码制过滤、回调背压和完成时关闭取景；旧事件不进入下一轮', async () => {
  let frame, finish
  const values = []
  const host = createExpoCameraDriver(
    picker(),
    (f) => (frame = f),
    () => true,
  )
  const { camera } = createCameraMedia('TEST', () => host.driver)
  const result = camera.scanContinuous(async (value) => {
    values.push(value)
    if (value === 'second') await new Promise((r) => (finish = r))
  })
  await tick()
  const f = frame
  host.decode(f, 'qr', 'first')
  await tick()
  host.decode(f, 'qr', 'first')
  host.decode(f, 'ean13', 'wrong-family')
  host.decode(f, 'qr', 'second')
  await tick()
  host.decode(f, 'qr', 'busy-drop')
  host.finish(f)
  assert.equal(frame, f)
  finish()
  assert.deepEqual(await result, { ok: true, value: { count: 2 } })
  assert.equal(frame, null)
  assert.deepEqual(values, ['first', 'second'])
  host.decode(f, 'qr', 'stale')
  assert.deepEqual(values, ['first', 'second'])
})
test('停止不再接收、拒绝/取消有区别，未开放的平台不会打开普通扫码冒充连续入口', async () => {
  const controller = new AbortController()
  let frame,
    calls = 0
  const host = createExpoCameraDriver(
    picker(),
    (f) => (frame = f),
    () => true,
  )
  const { camera } = createCameraMedia('TEST', () => host.driver)
  const p = camera.scanContinuous(() => calls++, { signal: controller.signal })
  await tick()
  const f = frame
  controller.abort()
  host.decode(f, 'qr', 'late')
  assert.equal((await p).reason, 'cancelled')
  assert.equal(calls, 0)
  const wx = taroCamera('weapp', {
    canIUse: () => true,
    scanCode: () => assert.fail(),
    chooseMedia: () => assert.fail(),
  })
  assert.equal((await wx.camera.scanContinuous(() => {})).reason, 'unsupported')
})
test('取消时尚未结束的系统授权不会并发打开第二个授权弹窗', async () => {
  const p = picker(),
    abort = new AbortController()
  let resolve,
    asked = 0,
    shown = 0
  p.getCameraPermissionsAsync = async () => ({ ...grant, granted: false })
  p.requestCameraPermissionsAsync = () => {
    asked++
    return new Promise((r) => (resolve = r))
  }
  const h = createExpoCameraDriver(
      p,
      (f) => {
        if (f) shown++
      },
      () => true,
    ),
    { camera } = createCameraMedia('TEST', () => h.driver)
  const first = camera.scanContinuous(() => {}, { signal: abort.signal })
  await tick()
  assert.equal(asked, 1)
  abort.abort()
  assert.equal((await first).reason, 'cancelled')
  assert.equal((await camera.scanQRCode()).reason, 'unavailable')
  assert.equal(asked, 1)
  resolve(grant)
  await tick()
  assert.equal(shown, 0)
})
