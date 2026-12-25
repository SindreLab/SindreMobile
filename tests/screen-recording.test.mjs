import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// 实际包 exports：微信/H5 不需 Expo，不请求浏览器设备，也不能从外部注册 Android 原生模块。
test('非原生公开入口明确降级，不读屏', async () => {
  const { screen, setScreenRecordingHost } = await import('sindremobile/hardware/controls')
  let called = false
  setScreenRecordingHost({record(){called=true}})
  assert.equal((await screen.record()).reason,'unsupported')
  assert.equal((await screen.stopRecording()).reason,'unsupported')
  assert.equal(called,false)
})

for (const os of ['android','ios']) {
  test('公开条件入口与合成宿主：'+os, () => {
    const target=fileURLToPath(new URL('./fixtures/screen-recording/consumer.mjs',import.meta.url))
    const r=spawnSync('node',['--conditions=react-native',target],{env:{...process.env,SCREEN_FIXTURE_OS:os},encoding:'utf8',timeout:15000})
    assert.equal(r.status,0,[r.stdout,r.stderr,r.error].join('\n'))
  })
}
