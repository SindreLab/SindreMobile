import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'

// 故意禁止解析 Taro；在干净子进程中直接导入原生入口。不冒充 Metro 或手机文件选择器实测。
test('原生文件子入口不加载 Taro，不碰真实网络或已有业务文件', () => {
  const source = `
    import assert from 'node:assert/strict'
    import { registerHooks } from 'node:module'
    registerHooks({ resolve(name, context, next) {
      if (name.startsWith('@tarojs/')) throw Error('原生代码不应加载 Taro')
      return next(name, context)
    } })
    let requests = 0, reads = 0, progress = 0
    globalThis.fetch = () => { requests++; throw Error('不应请求业务服务器') }
    const { file } = await import(process.argv[1])
    const { upload, download, TransferError } = await import(process.argv[2])
    const result = await file.pick()
    assert.equal(result.ok, false); assert.equal(result.reason, 'unsupported'); assert.ok(result.message.includes('网页'))
    const opts = { get file() { reads++; throw Error('不应读取文件') }, onProgress() { progress++ } }
    for (const task of [upload('https://fixture.invalid', opts), download('https://fixture.invalid', opts)]) {
      task.cancel(); await assert.rejects(task, e => e instanceof TransferError && e.reason === 'unsupported')
    }
    assert.deepEqual([requests, reads, progress], [0,0,0]); console.log('NATIVE_FILE_IMPORTS_PASS')
  `
  const out = execFileSync('node', ['--input-type=module','-e',source,
    new URL('../src/storage/file/index.native.ts', import.meta.url).href,
    new URL('../src/network/transfer/index.native.ts', import.meta.url).href], { encoding:'utf8' })
  assert.match(out, /NATIVE_FILE_IMPORTS_PASS/)
})
