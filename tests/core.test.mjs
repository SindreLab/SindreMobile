import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readQR } from '../src/hardware/camera/scan.ts'
import { unwrap, HttpError } from '../src/network/response.ts'
const root = dirname(dirname(fileURLToPath(import.meta.url)))

test('HTTP 只把 2xx 视作成功，其他状态无隐式重试或响应体泄漏', () => {
  assert.deepEqual(unwrap({ statusCode: 200, data: [1] }), [1])
  for (const statusCode of [0, 301, 403, 404, 429, 500]) {
    assert.throws(() => unwrap({ statusCode, data: 'private-body' }), e => e instanceof HttpError && e.status === statusCode && !e.message.includes('private-body'))
  }
})
test('扫码不支持时明确给出手输路径，警告去重且不记录原始字符串', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const first = await readQR('TEST-H5')
  assert.deepEqual(first, { ok: false, reason: 'unsupported', message: '此平台暂不支持扫码，可手动输入编号。' })
  await readQR('TEST-H5')
  assert.equal(warn.mock.callCount(), 1)
})
test('扫码成功仅返回原始结果；不自动打开、转发或记录', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  assert.deepEqual(await readQR('TEST-WX', async () => ({ result: 'test-number' })), { ok: true, value: 'test-number' })
  assert.equal(warn.mock.callCount(), 0)
})
for (const [errMsg, reason] of [
  ['scanCode:fail cancel', 'cancelled'], ['scanCode:fail auth deny private-data', 'permission_denied'],
  ['scanCode:fail no camera', 'unavailable'], ['scanCode:fail private-data', 'execution_failed'],
]) {
  test('原生扫码错误分类：' + reason, async t => {
    const warn = t.mock.method(console, 'warn', () => {})
    const result = await readQR('TEST-WX', async () => { throw { errMsg } })
    assert.equal(result.ok, false)
    assert.equal(result.reason, reason)
    assert.equal(warn.mock.callCount(), reason === 'cancelled' ? 0 : 1)
    assert.doesNotMatch(JSON.stringify(warn.mock.calls.map(x => x.arguments)), /private-data/)
  })
}
test('无扫码内容不是成功', async t => {
  t.mock.method(console, 'warn', () => {})
  assert.equal((await readQR('EMPTY', async () => ({ result: '' }))).reason, 'execution_failed')
})
test('所有手写业务源码合计不超过 50 行（配置和标准页面壳另列）', () => {
  const dir = join(root, 'examples/field-notes')
  const files = readdirSync(dir,{recursive:true}).filter(f => statSync(join(dir,f)).isFile() && /\.[cm]?[jt]sx?$/.test(extname(f)) && !/\.config\.[jt]s$/.test(f))
  const totals = files.map(f => [f, readFileSync(join(dir,f),'utf8').trimEnd().split('\n').length])
  assert.ok(totals.length >= 2)
  assert.ok(totals.reduce((n,x) => n + x[1], 0) <= 50, JSON.stringify(totals))
})
