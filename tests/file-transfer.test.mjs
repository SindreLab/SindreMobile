import test from 'node:test'
import assert from 'node:assert/strict'
import { runTransfer, downloadName, TransferError } from '../src/network/transfer/task.ts'
import { wxDownload, wxUpload } from '../src/network/transfer/weapp.ts'
import { pickFile } from '../src/storage/file/picker.ts'
import { HttpError } from '../src/network/response.ts'

const endpoint = 'https://fixture.invalid/files/sample.bin?session=not-a-real-secret'
const selected = { name: 'sample.bin', path: 'wxfile://tmp/fixture', size: 3 }
const opt = { file: selected, field: 'source', form: { version: 'test' } }
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const reason = value => error => error instanceof TransferError && error.reason === value

function fakeWeapp() {
  let open, fail, listener, aborts = 0, releases = 0
  const calls = []
  const start = (method, params) => {
    calls.push({ method, params })
    return Object.assign(new Promise((ok, no) => { open = ok; fail = no }), {
      onProgressUpdate(fn) { listener = fn },
      offProgressUpdate(fn) { assert.equal(listener, fn); listener = undefined; releases++ },
      abort() { aborts++; fail({ errMsg: 'operation:fail abort' }) },
    })
  }
  return { api: { canIUse: () => true, uploadFile: p => start('POST', p), downloadFile: p => start('GET', p) },
    success: value => open(value), fail: value => fail(value), progress: v => listener?.(v),
    calls, aborts: () => aborts, releases: () => releases }
}
const upload = (host, options = {}) => runTransfer(endpoint, options, (ms, progress) => wxUpload(host.api, endpoint, opt, ms, progress))
const download = (host, options = {}) => runTransfer(endpoint, options, (ms, progress) => wxDownload(host.api, endpoint, ms, progress))

test('微信仅显式选择一项，不读文件内容、不上传', async () => {
  let requests = 0
  const api = { canIUse: k => k === 'chooseMessageFile', async chooseMessageFile(p) {
    assert.deepEqual(p, { count: 1, type: 'all' }); requests++; return { tempFiles: [selected] }
  } }
  assert.deepEqual(await pickFile('weapp', api), { ok: true, value: selected })
  assert.equal(requests, 1)
})
test('微信取消、拒绝、空结果与不支持分别返回；RN 不调用微信适配器', async () => {
  const options = { canIUse: () => true, chooseMessageFile: async () => ({ tempFiles: [] }) }
  for (const [text, why] of [['fail cancel', 'cancelled'], ['fail auth deny', 'permission_denied'], ['fail other', 'execution_failed']]) {
    assert.equal((await pickFile('weapp', { ...options, chooseMessageFile: async () => { throw { errMsg: text } } })).reason, why)
  }
  assert.equal((await pickFile('weapp', options)).reason, 'execution_failed')
  assert.equal((await pickFile('weapp', { ...options, canIUse: () => false })).reason, 'unsupported')
  assert.equal((await pickFile('rn', { canIUse() { assert.fail('不应调用') } })).reason, 'unsupported')
})
test('上传传参、字节进度、原始文本及收尾；完成后取消无副作用', async () => {
  const host = fakeWeapp(), log = []
  const task = upload(host, { timeout: 1234, onProgress: v => log.push(v) })
  assert.deepEqual(host.calls, [{ method: 'POST', params: { url: endpoint, name: 'source', filePath: selected.path, formData: { version: 'test' }, timeout: 1234 } }])
  host.progress({ totalBytesSent: 3, totalBytesExpectedToSend: 5 })
  host.success({ statusCode: 201, data: 'saved' })
  assert.equal(await task, 'saved'); task.cancel()
  host.progress({ totalBytesSent: 5, totalBytesExpectedToSend: 5 })
  assert.deepEqual(log, [{ loaded: 3, total: 5, percent: 60 }])
  assert.equal(host.aborts(), 0); assert.equal(host.releases(), 1)
})
test('下载返回临时路径，长度未知不捏造百分比，忽略无效进度', async () => {
  const host = fakeWeapp(), log = []
  const task = download(host, { onProgress: v => log.push(v) })
  host.progress({ totalBytesWritten: 4, totalBytesExpectedToWrite: -1 })
  host.progress({ totalBytesWritten: -1, totalBytesExpectedToWrite: 10 })
  host.success({ statusCode: 200, tempFilePath: selected.path })
  assert.deepEqual(await task, { path: selected.path, name: 'sample.bin' })
  assert.deepEqual(log, [{ loaded: 4 }]); assert.equal(host.releases(), 1)
  assert.equal(downloadName('https://fixture.invalid/?fake=filename.xyz'), 'download')
})
test('上传和下载非 2xx 不当成功，不重试 POST，错误不含服务端文本', async () => {
  for (const op of [upload, download]) {
    const host = fakeWeapp(), task = op(host)
    host.success({ statusCode: 503, data: 'private fixture response', tempFilePath: selected.path })
    await assert.rejects(task, e => e instanceof HttpError && e.status === 503 && !e.message.includes('private'))
    assert.equal(host.calls.length, 1)
  }
})
test('微信下载 2xx 但无临时文件仍报错，微信上传拒绝浏览器文件', async () => {
  const host = fakeWeapp(), task = download(host)
  host.success({ statusCode: 200, tempFilePath: '' })
  await assert.rejects(task, reason('execution_failed'))
  assert.throws(() => wxUpload(host.api, endpoint, { file: { name: 'x', blob: new Blob() } }, 50), reason('invalid_input'))
})
test('缺少微信上传/下载 API 时不调用不支持的平台方法', async () => {
  const host = fakeWeapp()
  host.api.canIUse = () => false
  await assert.rejects(upload(host), reason('unsupported'))
  await assert.rejects(download(host), reason('unsupported'))
  assert.deepEqual(host.calls, [])
})
test('拒绝非 HTTPS、内嵌密码、反斜线和非法超时；从未触发底层任务', async () => {
  let called = 0
  for (const [url, ms] of [['http://invalid', 10], ['https://name:pass@invalid', 10], ['https://', 10],
    ['https://host\\ev', 10], [endpoint, 0], [endpoint, Infinity], [endpoint, 3e11]]) {
    await assert.rejects(runTransfer(url, { timeout: ms }, () => { called++ }), reason('invalid_input'))
  }
  assert.equal(called, 0)
})
test('预取消零请求；传输中外部或 task.cancel 仅中止一次且解绑', async () => {
  const pre = fakeWeapp(), ac = new AbortController()
  ac.abort(); await assert.rejects(download(pre, { signal: ac.signal }), reason('cancelled'))
  assert.equal(pre.calls.length, 0)
  for (const external of [true, false]) {
    const host = fakeWeapp(), ctrl = new AbortController(), counts = []
    const task = upload(host, { signal: ctrl.signal, onProgress: v => counts.push(v) })
    if (external) ctrl.abort(); else task.cancel()
    task.cancel(); ctrl.abort()
    await assert.rejects(task, reason('cancelled'))
    host.progress({ totalBytesSent: 1, totalBytesExpectedToSend: 1 })
    assert.equal(host.aborts(), 1); assert.equal(host.releases(), 1); assert.equal(counts.length, 0)
  }
})
test('本地超时中止；平台超时/失败分类且不泄漏地址', async () => {
  const host = fakeWeapp()
  await assert.rejects(download(host, { timeout: 10 }), reason('timeout'))
  assert.equal(host.aborts(), 1)
  for (const [msg, why] of [['request:fail timeout', 'timeout'], ['private fixture text', 'execution_failed']]) {
    const item = fakeWeapp(), task = download(item); item.fail({ errMsg: msg })
    await assert.rejects(task, e => reason(why)(e) && !e.message.includes('private'))
  }
})
test('同步进度回调触发取消时仍中止并释放；不把取消变成成功', async () => {
  const ctrl = new AbortController(); let aborts = 0, releases = 0
  const t = runTransfer(endpoint, { signal: ctrl.signal, onProgress: () => ctrl.abort() }, (_ms, notify) => {
    notify(1, 2); return { result: Promise.resolve('late'), abort() { aborts++ }, release() { releases++ } }
  })
  await assert.rejects(t, reason('cancelled')); await tick()
  assert.equal(aborts, 1); assert.equal(releases, 1)
})

test('微信上传透传显式业务幂等键，非法值在创建平台任务前失败',async()=>{
  const host=fakeWeapp()
  const run=wxUpload(host.api,endpoint,{...opt,idempotencyKey:'file-order-1'},50)
  assert.deepEqual(host.calls[0].params.header,{'Idempotency-Key':'file-order-1'})
  host.success({statusCode:200,data:'saved'});assert.equal(await run.result,'saved')
  assert.throws(()=>wxUpload(host.api,endpoint,{...opt,idempotencyKey:'bad\r\nvalue'},50),reason('invalid_input'))
  assert.equal(host.calls.length,1)
})
