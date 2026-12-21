import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = fileURLToPath(new URL('../', import.meta.url))
const temp = mkdtempSync(join(tmpdir(), 'sindremobile-storage-'))
const project = join(temp, 'consumer')
const run = (args, cwd) => execFileSync(process.execPath, args, {cwd, stdio:'inherit', timeout:180_000})
let server, browser
try {
  run(['cli/index.mjs','create',project],root)
  writeFileSync(join(project,'examples/field-notes/pages/index/index.tsx'), `import { useEffect, useState } from 'react'
import { Button, Text, View } from '@tarojs/components'
import { storage, secureStorage } from 'sindremobile/storage'

const key = 'qa-workbench'
export default function StorageDemo() {
  const [value, setValue] = useState('等待')
  const [reason, setReason] = useState('')
  async function reload() {
    const result = await storage.get(key)
    setValue(result.ok ? String(result.value ?? '没有偏好') : result.reason)
  }
  useEffect(() => { void reload() }, [])
  async function save() {
    await storage.set(key, '紧凑')
    await reload()
  }
  async function remove() {
    await storage.remove(key)
    await reload()
  }
  async function denied() {
    const result = await secureStorage.set('fixture', 'synthetic-secure-qa-only')
    setReason(result.ok ? 'unexpected' : result.reason)
  }
  return <View>
    <Text>{'布局：' + value}</Text>
    <Button onClick={save}>保存偏好</Button>
    <Button onClick={remove}>清除这个偏好</Button>
    <Button onClick={denied}>检查安全存储</Button>
    <Text>{reason}</Text>
  </View>
}`)
  assert.equal(readFileSync(join(project,'bun.lock'),'utf8'),readFileSync(join(root,'bun.lock'),'utf8'))
  symlinkSync(join(root,'node_modules'),join(project,'node_modules'),'junction')
  for (const target of ['weapp','h5']) {
    run(['cli/index.mjs','build',target],project)
    const dir=join(project,'dist',target)
    const code=readdirSync(dir,{recursive:true}).filter(name=>String(name).endsWith('.js'))
      .map(name=>readFileSync(join(dir,String(name)),'utf8')).join('\n')
    for (const marker of ['sindremobile.kv.', 'storage.secure', 'removeStorage'])
      assert.ok(code.includes(marker), target + ': 缺少公共 KV 代码 ' + marker)
    console.log('public storage consumer build: ' + target)
  }
  if (!process.argv.includes('--build-only')) {
    const dist = join(project,'dist/h5')
    server = createServer((req,res) => {
      try {
        const url = decodeURIComponent(new URL(req.url,'http://localhost').pathname)
        const file = resolve(dist,'.' + (url==='/'?'/index.html':url))
        if (!file.startsWith(dist + sep) || !statSync(file).isFile()) throw Error()
        const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css'}
        res.writeHead(200,{'Content-Type':mime[extname(file)] || 'application/octet-stream'})
        createReadStream(file).pipe(res)
      } catch { res.writeHead(404).end() }
    })
    server.listen(0,'127.0.0.1');await once(server,'listening')
    const origin='http://127.0.0.1:' + server.address().port
    browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined})
    const context=await browser.newContext()
    const page=await context.newPage()
    const errors=[]; page.on('pageerror',e=>errors.push(e.message))
    const text = value => page.getByText(value,{exact:true})
    await page.goto(origin); await text('布局：没有偏好').waitFor()
    await page.evaluate(()=>localStorage.setItem('synthetic-non-sdk-key','untouched'))
    await text('保存偏好').click(); await text('布局：紧凑').waitFor()
    await page.reload(); await text('布局：紧凑').waitFor()
    const another=await browser.newPage()
    await another.goto(origin); await another.getByText('布局：没有偏好',{exact:true}).waitFor(); await another.close()
    await text('检查安全存储').click(); await text('unsupported').waitFor()
    const entries=await page.evaluate(()=>Object.entries(localStorage))
    assert.ok(entries.some(([k])=>k === 'sindremobile.kv.qa-workbench'))
    assert.ok(!entries.some(([k,v])=>k.startsWith('sindremobile.secure.') || v.includes('synthetic-secure-qa-only')))
    await text('清除这个偏好').click(); await text('布局：没有偏好').waitFor()
    assert.equal(await page.evaluate(()=>localStorage.getItem('synthetic-non-sdk-key')),'untouched')
    assert.deepEqual(errors,[])
    console.log('Chromium: reload persists; new context isolated; secure fallback never writes; per-key removal verified')
  }
} finally {
  await browser?.close()
  if (server?.listening) await new Promise(done=>server.close(done))
  rmSync(temp,{recursive:true,force:true})
}
