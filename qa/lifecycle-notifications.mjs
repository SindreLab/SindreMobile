import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = fileURLToPath(new URL('../', import.meta.url))
const temp = mkdtempSync(join(tmpdir(), 'sindremobile-lifecycle-'))
const project = join(temp, 'consumer')
const run = (cmd, args, cwd) => execFileSync(cmd, args, {cwd, stdio: 'inherit', timeout: 180_000})
let server, browser
try {
  run(process.execPath, ['cli/index.mjs', 'create', project], root)
  writeFileSync(join(project, 'examples/field-notes/pages/index/index.tsx'), `import { useEffect, useState } from 'react'
import { Button, Text, View } from '@tarojs/components'
import { lifecycle } from 'sindremobile/app/lifecycle'
import { notification } from 'sindremobile/system/notification'

export default function Example() {
  const [state, setState] = useState('loading')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    const initial = lifecycle.getState()
    setState(initial.ok ? initial.value : initial.reason)
    const sub = lifecycle.onChange(e => {
      setState(e.state)
      // 仅在隔离 QA 页记录状态枚举，不存真实应用或用户信息。
      if (typeof sessionStorage !== 'undefined') {
        const rows = JSON.parse(sessionStorage.getItem('sm-qa-lifecycle') || '[]')
        sessionStorage.setItem('sm-qa-lifecycle', JSON.stringify([...rows, e]))
      }
    })
    return sub.ok ? sub.value : undefined
  }, [])
  async function checkDenied() {
    // 此验收永不向用户设备发送通知，也不主动弹出授权申请。
    if (typeof Notification === 'undefined' || Notification.permission !== 'denied') return
    const result = await notification.show('验收')
    setNotice(result.ok ? 'unexpected' : result.reason)
  }
  return <View><Text>{'状态：' + state}</Text><Button onClick={checkDenied}>验证已拒绝通知</Button><Text>{notice}</Text></View>
}`)
  // 消费端按同一锁文件复用已安装依赖，不下载也不重复复制几百 MB 的构建工具。
  assert.equal(readFileSync(join(project, 'bun.lock'), 'utf8'), readFileSync(join(root, 'bun.lock'), 'utf8'))
  symlinkSync(join(root, 'node_modules'), join(project, 'node_modules'), 'junction')
  for (const platform of ['weapp', 'h5']) {
    run(process.execPath, ['cli/index.mjs', 'build', platform], project)
    const directory = join(project, 'dist', platform)
    const js = readdirSync(directory, {recursive:true}).filter(f => String(f).endsWith('.js'))
      .map(file => readFileSync(join(directory, String(file)),'utf8')).join('\n')
    for (const name of ['visibilitychange','showNotification','offAppHide'])
      assert.ok(js.includes(name), platform + ' 产物缺少本轮真实公共入口：' + name)
    console.log('public consumer build:', platform)
  }

  if (!process.argv.includes('--build-only')) {
    const dist = join(project, 'dist/h5')
    server = createServer((req, res) => {
      try {
        const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
        if (path === '/away.html') { res.writeHead(200, {'Content-Type':'text/html'}).end('<p>away</p>'); return }
        const target = resolve(dist, '.' + (path === '/' ? '/index.html' : path))
        if (!target.startsWith(dist + sep) || !existsSync(target) || !statSync(target).isFile()) throw Error()
        const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css'}[extname(target)]
        res.writeHead(200, {'Content-Type':mime || 'application/octet-stream'}); createReadStream(target).pipe(res)
      } catch { res.writeHead(404).end() }
    })
    server.listen(0, '127.0.0.1'); await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
      ignoreDefaultArgs:['--disable-back-forward-cache']})
    const context = await browser.newContext()
    await context.grantPermissions([], {origin})
    const page = await context.newPage()
    await page.addInitScript(() => addEventListener('pageshow', e => { globalThis.__smQARestored = e.persisted }))
    const errors = []; page.on('pageerror', e => errors.push(e.message))
    await page.goto(origin)
    await page.getByText('状态：foreground', {exact:true}).waitFor()
    assert.equal(await page.evaluate(() => Notification.permission), 'denied', '必须先明确拒绝通知再测试；不得真实出通知')
    await page.getByText('验证已拒绝通知', {exact:true}).click()
    await page.getByText('permission_denied', {exact:true}).waitFor()
    // 真实导航驱动 document.visibilityState；不覆盖原生 getter 或合成 change 事件。
    const events = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('sm-qa-lifecycle') || '[]'))
    await page.goto(origin + '/away.html')
    assert.ok((await events()).some(e => e.state === 'background' && !e.resumed), '离开页面没有记录真实隐藏事件')
    // BFCache 恢复旧文档时不会重新触发 load；以可见业务状态为准。
    await page.evaluate(() => history.back())
    await page.getByText('状态：foreground', {exact:true}).waitFor()
    const restored = await page.evaluate(() => globalThis.__smQARestored)
    if (restored) assert.ok((await events()).some(e => e.previous === 'background' && e.state === 'foreground' && e.resumed))
    assert.deepEqual(errors, [])
    console.log('Chromium: foreground, real navigation → background, notification denied; back navigation:',
      restored ? 'BFCache foreground resume verified' : 'fresh document, not a resume')
  }
} finally {
  await browser?.close()
  if (server?.listening) await new Promise(done => server.close(done))
  rmSync(temp, {recursive:true, force:true})
}
