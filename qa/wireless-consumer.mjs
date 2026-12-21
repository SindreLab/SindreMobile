import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('..', import.meta.url))
const scratch = await mkdtemp(join(tmpdir(), 'sm-wireless-consumer-'))
const project = join(scratch, 'app')
const run = (tool, args, cwd) => execFileSync(tool, args, { cwd, stdio: 'inherit' })
const source = [
  'import { useState } from "react"',
  'import { Action, Entry, Screen } from "sindremobile/ui"',
  'import { wifi } from "sindremobile/hardware/wifi"',
  'import { bluetooth } from "sindremobile/hardware/bluetooth"',
  'import { permission } from "sindremobile/system/permission"',
  'export default function WirelessCheck() {',
  '  const [note,setNote] = useState("SM-WIRELESS-CONSUMER")',
  '  const check = async () => {',
  '    if (process.env.TARO_ENV === "weapp") {',
  '      setNote([wifi.isConnected.name,bluetooth.scan.name,permission.getStatus.name,bluetooth.getServices.name,bluetooth.getCharacteristics.name,bluetooth.read.name,bluetooth.write.name,bluetooth.subscribe.name].join(",")); return',
  '    }',
  '    const target = {deviceId:"QA-ONLY",serviceId:"180D",characteristicId:"2A37"}',
  '    const list = await Promise.all([wifi.isConnected("QA-ONLY"),bluetooth.scan(),permission.getStatus("camera"),',
  '      bluetooth.getServices(target.deviceId),bluetooth.getCharacteristics(target),bluetooth.read(target),',
  '      bluetooth.write({...target,value:new Uint8Array([1])}),bluetooth.subscribe(target,()=>{})])',
  '    setNote(list.map(value => value.ok ? "unexpected" : value.reason).join(","))',
  '  }',
  '  return <Screen title="无线兼容验收"><Action onPress={check}>查看兼容性</Action><Entry title={note}/></Screen>',
  '}',
].join('\n')

async function browserGate(root) {
  const { chromium } = await import('playwright-core')
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css' }
  const server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
      const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
      if (!file.startsWith(root + sep) || !(await stat(file)).isFile()) throw Error()
      res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' })
      createReadStream(file).pipe(res)
    } catch { res.writeHead(404).end() }
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  let browser
  try {
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined })
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    // 浏览器端即使有 wx 名字，也不能触及它的任何方法。
    await page.addInitScript(() => { window.wx = new Proxy({}, { get() { throw new Error('touched mini-program host on H5') } }) })
    const failures = [], requests = []
    page.on('pageerror', err => failures.push(err.message))
    const origin = 'http://127.0.0.1:' + server.address().port
    await page.route('**/*', route => {
      const url = route.request().url()
      if (!url.startsWith(origin + '/')) { failures.push('unexpected external request'); return route.abort() }
      return route.continue()
    })
    await page.goto(origin)
    await page.getByText('SM-WIRELESS-CONSUMER', { exact: true }).waitFor()
    page.on('request', req => requests.push(new URL(req.url()).pathname))
    await page.getByRole('button', { name: '查看兼容性' }).click()
    await page.getByText(Array(8).fill('unsupported').join(','), { exact: true }).waitFor()
    assert.deepEqual(requests, [])
    assert.deepEqual(failures, [])
    console.log('真 H5 浏览器：Wi-Fi/BLE/权限及 GATT 共8项明确 unsupported；没有原生宿主调用、没有请求或页面错误。')
  } finally { try { await browser?.close() } finally { server.closeAllConnections(); server.close() } }
}

try {
  run(process.execPath, ['cli/index.mjs','create',project], repo)
  await writeFile(join(project, 'examples/field-notes/pages/index/index.tsx'), source + '\n')
  run(process.env.BUN_EXECUTABLE || 'bun', ['install','--offline','--frozen-lockfile'], project)
  for (const platform of ['weapp', 'h5']) {
    run(process.execPath, ['cli/index.mjs','build',platform], project)
    const root = join(project,'dist',platform)
    const files = await readdir(root, { recursive: true })
    const js = (await Promise.all(files.filter(name => name.endsWith('.js')).map(name => readFile(join(root,name),'utf8')))).join('\n')
    assert.ok(js.includes('SM-WIRELESS-CONSUMER'), '独立业务页确实进入产物')
    if (platform === 'weapp') {
      for (const name of ['getConnectedWifi','startBluetoothDevicesDiscovery','getSetting','getBLEDeviceServices','getBLEDeviceCharacteristics',
        'readBLECharacteristicValue','writeBLECharacteristicValue','notifyBLECharacteristicValueChange']) assert.ok(js.includes(name), name + ' 进入微信产物')
      const config = JSON.parse(await readFile(join(root,'app.json'),'utf8'))
      assert.deepEqual(config.pages, ['pages/index/index'])
      assert.ok((await stat(join(root,config.pages[0]+'.wxml'))).size > 0)
    }
    console.log(platform, '独立生成项目消费通过（不是设备运行）')
  }
  if (process.argv.includes('--browser')) await browserGate(join(project,'dist','h5'))
} finally {
  // 只清理本进程刚创建的临时目录。
  await rm(scratch, { recursive: true, force: true })
}
