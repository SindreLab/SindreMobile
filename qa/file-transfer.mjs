// 真实 H5 XHR + 本机 HTTPS 夹具；不接外网，不上传用户文件，不改变生产 TLS 策略。
// 依赖沿用 qa/playwright-core 和项目已安装的 Taro；本机须有 openssl 和 Chromium。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, cp, readFile, rm, symlink } from 'node:fs/promises'
import { createServer } from 'node:https'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tmp = await mkdtemp(join(tmpdir(), 'sindremobile-file-qa-'))
const project = join(tmp, 'consumer')
const run = (exe, args, cwd) => {
  const r = spawnSync(exe, args, { cwd, stdio: 'inherit', timeout: 300000 })
  if (r.status !== 0) throw r.error ?? Error('验收命令失败：' + exe)
}
let browser, server
try {
  run(process.execPath, ['cli/index.mjs', 'create', project], root)
  await symlink(join(root, 'node_modules'), join(project, 'node_modules'), 'junction')
  await cp(join(root, 'qa/fixtures/file-consumer.tsx'), join(project, 'examples/field-notes/pages/index/index.tsx'))
  for (const platform of ['weapp', 'h5']) run(process.execPath, ['cli/index.mjs', 'build', platform], project)
  // 测试密钥仅限自动销毁的随机目录；不要导入系统信任库。
  run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
    '-keyout', 'key.pem', '-out', 'cert.pem'], tmp)
  const bytes = Buffer.from([0, 31, 255, 0, 48, 10, 7, 17])
  const requests = { upload: 0, download: 0, failed: 0, slow: 0 }
  let wireError
  const dir = join(project, 'dist', 'h5')
  server = createServer({ key: await readFile(join(tmp, 'key.pem')), cert: await readFile(join(tmp, 'cert.pem')) },
    async (req, res) => {
      try {
        const path = new URL(req.url, 'https://localhost').pathname
        if (path === '/fixture/upload') {
          requests.upload++
          const parts = []; let size = 0
          for await (const chunk of req) {
            size += chunk.length
            if (size > 65536) { res.writeHead(413).end(); return }
            parts.push(chunk)
          }
          assert.equal(req.method, 'POST'); assert.equal(req.headers['idempotency-key'], 'file-qa-01')
          const data = await new Response(Buffer.concat(parts), { headers: { 'content-type': req.headers['content-type'] } }).formData()
          assert.equal(data.get('group'), 'qa')
          const asset = data.get('asset')
          assert.equal(asset.name, 'binary-fixture.bin')
          assert.deepEqual(Buffer.from(await asset.arrayBuffer()), bytes)
          res.writeHead(201, { 'Content-Type': 'text/plain' }).end('uploaded-exact-bytes'); return
        }
        if (path === '/fixture/sample.bin') {
          requests.download++
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.length }).end(bytes); return
        }
        if (path === '/fixture/503') { requests.failed++; res.writeHead(503).end(); return }
        if (path === '/fixture/slow') { requests.slow++; return } // 客户端主动取消/超时应关闭连接。
        const target = resolve(dir, '.' + decodeURIComponent(path === '/' ? '/index.html' : path))
        if (!target.startsWith(dir + sep)) { res.writeHead(404).end(); return }
        let file
        try { file = await readFile(target) } catch { res.writeHead(404).end(); return }
        const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[extname(target)]
        res.writeHead(200, { 'Content-Type': mime ?? 'application/octet-stream' }).end(file)
      } catch (err) { wireError = err; res.writeHead(500).end() }
    })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const origin = 'https://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined })
  // 仅此匿名回环上下文忽略一次性证书。所有非 fixture-origin 请求均被阻止。
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } })
  await context.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort())
  const page = await context.newPage(), errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  const status = value => page.waitForFunction(v => document.getElementById('status')?.textContent === v, value)
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#pick').click()
  await (await chooser).setFiles({ name: 'binary-fixture.bin', mimeType: 'application/octet-stream', buffer: bytes })
  await status('picked:binary-fixture.bin:' + bytes.length)
  assert.equal(requests.upload, 0, '单纯选择不会上传')
  await page.locator('#upload').click(); await status('uploaded-exact-bytes')
  assert.match(await page.locator('#progress').textContent(), /^up:[1-9][0-9]*$/)
  await page.locator('#download').click(); await status([...bytes].join(','))
  assert.equal(await page.locator('#progress').textContent(), 'down:' + bytes.length)
  await page.locator('#failed').click(); await status('http:503')
  const slowRequest = page.waitForRequest(r => r.url() === origin + '/fixture/slow')
  await page.locator('#slow').click(); await slowRequest; await status('pending')
  await page.locator('#cancel').click(); await status('cancelled')
  await page.locator('#timeout').click(); await status('timeout')
  if (wireError) throw wireError
  assert.deepEqual(requests, { upload: 1, download: 1, failed: 1, slow: 2 })
  assert.deepEqual(errors, [])
  console.log('FILE_TRANSFER_PASS', JSON.stringify({ browser: browser.version(), requests, bytes: bytes.length, weapp: 'compiled-only', deviceVerified: false }))
} finally {
  try { await browser?.close() } finally {
    if (server?.listening) {
      const closed = new Promise(r => server.close(r)); server.closeAllConnections(); await closed
    }
    await rm(tmp, { recursive: true, force: true })
  }
}
