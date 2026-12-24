import test from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { createFileVault, webFileVault, createSessionVault } from '../src/security/vault.ts'
import { createScreenPrivacy } from '../src/security/privacy.ts'

test('仅对本应用新建的文件按本人的不可导出密钥往返；另一账户或丢失密钥不得输出明文', async () => {
  const alice = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
  const bob = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
  const raw = Uint8Array.of(7, 0, 124, 229, 3),
    a = webFileVault(async (id) => (id === 'local-v1' ? alice : undefined), webcrypto),
    b = webFileVault(async () => bob, webcrypto)
  const x = await a.encryptFile(raw, 'local-v1'),
    y = await a.encryptFile(raw, 'local-v1')
  assert.ok(x.ok && y.ok)
  assert.notDeepEqual(x.value.encrypted, y.value.encrypted)
  assert.deepEqual((await a.decryptFile(x.value)).value, raw)
  assert.equal((await b.decryptFile(x.value)).ok, false)
  assert.equal((await a.decryptFile({ ...x.value, keyId: 'absent' })).ok, false)
  const modified = { ...x.value, encrypted: x.value.encrypted.slice() }
  modified.encrypted[modified.encrypted.length - 1] ^= 1
  assert.equal('value' in (await a.decryptFile(modified)), false)
  assert.equal((await createFileVault().encryptFile(raw, 'local-v1')).reason, 'unsupported')
})
test('本次会话示例只支持 session，另一实例无原密钥；从不读第三方格式', async () => {
  const v = await createSessionVault(),
    other = await createSessionVault()
  assert.ok(v.ok && other.ok)
  const encoded = await v.value.encryptFile(new Uint8Array(), 'session')
  assert.ok(encoded.ok)
  assert.ok((await v.value.decryptFile(encoded.value)).ok)
  assert.equal((await other.value.decryptFile(encoded.value)).ok, false)
  assert.equal((await v.value.decryptFile({ ...encoded.value, format: 'unknown' })).ok, false)
})
test('Android 截图/任务预览共享一次原生保护，任一中间释放不能撤掉另一方保护', async () => {
  const calls = []
  let fail = true
  const h = {
    isAvailableAsync: async () => true,
    preventScreenCaptureAsync: async (k) => calls.push(['on', k]),
    allowScreenCaptureAsync: async (k) => {
      if (fail) throw Error()
      calls.push(['off', k])
    },
  }
  const p = createScreenPrivacy('android', h),
    [a, b] = await Promise.all([p.preventScreenshot(), p.hidePreview()])
  assert.ok(a.ok && b.ok)
  assert.equal(calls.length, 1)
  assert.ok((await a.value.release()).ok)
  assert.equal(calls.length, 1)
  assert.equal((await b.value.release()).ok, false)
  fail = false
  assert.ok((await b.value.release()).ok)
  assert.ok((await b.value.release()).ok)
  assert.deepEqual(calls, [
    ['on', 'sindremobile.application.privacy'],
    ['off', 'sindremobile.application.privacy'],
  ])
})
test('iOS 仅返回官方任务切换保护；H5 即使有宿主也不冒充系统防截屏', async () => {
  const c = []
  const h = {
    isAvailableAsync: async () => true,
    enableAppSwitcherProtectionAsync: async (n) => c.push(n),
    disableAppSwitcherProtectionAsync: async () => c.push('off'),
  }
  const p = createScreenPrivacy('ios', h)
  assert.equal((await p.preventScreenshot()).reason, 'unsupported')
  const v = await p.hidePreview()
  assert.ok(v.ok)
  assert.equal(v.value.kind, 'ios-app-switcher')
  await v.value.release()
  assert.deepEqual(c, [1, 'off'])
  assert.equal((await createScreenPrivacy('web', h).hidePreview()).reason, 'unsupported')
})
