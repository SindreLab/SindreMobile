/** 真实部署用户界面+TLS 工作区；地图供应商边界是合成夹具，没有 API key 或第三方调用。 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { openDesk } from '../orders/service.mjs'
import { createAmapDataServer } from '../../src/map/server.ts'
const [project, output] = process.argv.slice(2)
if (!output) throw Error('node templates/capabilities/map-browser.mjs <生成的地图工程> <截图目录>')
const { chromium } = createRequire(new URL('../../qa/package.json', import.meta.url))(
  'playwright-core',
)
const temp = mkdtempSync(join(tmpdir(), 'sm-data-map-')),
  key = join(temp, 'key'),
  cert = join(temp, 'cert'),
  code = randomBytes(24).toString('hex')
let s, b
try {
  mkdirSync(output, { recursive: true })
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost,IP:127.0.0.1',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  )
  const received = []
  const provider = createAmapDataServer({
    key: 'synthetic-fixture-only',
    fetch: async (input) => {
      const u = new URL(input)
      received.push(u.pathname)
      if (u.pathname === '/v3/place/text')
        return Response.json({
          status: '1',
          pois: [{ name: '合成公园（联调）', location: '116.4,39.9' }],
        })
      if (u.pathname === '/v3/direction/walking')
        return Response.json({
          status: '1',
          route: { paths: [{ distance: '870', duration: '660' }] },
        })
      throw Error('unexpected route')
    },
  })
  s = await openDesk({
    dist: resolve(project, 'dist/h5'),
    key: readFileSync(key),
    cert: readFileSync(cert),
    accountCodes: new Map([[code, 'atelier']]),
    mapData: provider,
  })
  b = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ['--disable-dev-shm-usage','--disable-gpu','--renderer-process-limit=1'],
  })
  const c = await b.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    colorScheme: 'light',
    locale: 'zh-CN',
    ignoreHTTPSErrors: true,
    reducedMotion: 'reduce',
  })
  const exceptions = [],
    external = []
  await c.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (u.origin === s.origin || ['data:', 'blob:'].includes(u.protocol)) return route.continue()
    external.push(u.origin)
    return route.abort()
  })
  const p = await c.newPage()
  p.on('pageerror', (e) => exceptions.push(e.name))
  p.setDefaultTimeout(12500)
  const click = (t) => p.getByRole('button', { name: t, exact: true }).click(),
    see = (t) => p.getByText(t, { exact: true }).first().waitFor()

  await p.goto(s.origin)
  await click('使用自己的地图服务')
  await p.getByLabel('工作室访问码').fill(code)
  await click('登录地图服务')
  await p.getByLabel('向高德查询的地点（示例城市：北京）').fill('公园')
  assert.deepEqual(received, [])
  await click('查询地点列表')
  await see('合成公园（联调）')
  await click('查询示例行程里程')
  await see('步行 870 米，约 11 分钟。')
  await p.getByRole('heading', { name: '工作区地图数据' }).scrollIntoViewIfNeeded()
  await p.getByText('步行 870 米，约 11 分钟。', { exact: true }).scrollIntoViewIfNeeded()
  await p.screenshot({ path: join(output, '07-workspace-map-390.png'), animations: 'disabled' })
  await click('退出地图服务')
  await see('本次工作区地图会话已退出。')
  assert.deepEqual(received, ['/v3/place/text', '/v3/direction/walking'])
  assert.deepEqual(external, [])
  assert.deepEqual(exceptions, [])
  const result = {
    browser: b.version(),
    viewport: '390×844',
    inputAloneIssuedQuery: false,
    operatorQueries: received.length,
    syntheticProvider: true,
    externalCalls: 0,
    errors: 0,
    realDevice: false,
  }
  writeFileSync(join(output, 'map-query-result.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result))
} finally {
  await b?.close()
  await s?.close()
  rmSync(temp, { recursive: true, force: true })
}
