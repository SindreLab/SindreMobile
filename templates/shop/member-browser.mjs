/** 实际生成会员页、真实 TLS 工作区和本机合成账号。没有支付、积分、真实设备身份或第三方商户。 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { openDesk } from '../orders/service.mjs'
const [project, output, option] = process.argv.slice(2)
const rewards = option === '--benefits'
if (!output) throw Error('node templates/shop/member-browser.mjs <生成的 member 渲染目录> <截图目录>')
const { chromium } = createRequire(new URL('../../qa/package.json', import.meta.url))(
  'playwright-core',
)
const temp = mkdtempSync(join(tmpdir(), 'sm-member-view-')),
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
  s = await openDesk({
    dist: resolve(project, 'dist/h5'),
    demoBenefits: rewards,
    key: readFileSync(key),
    cert: readFileSync(cert),
    accountCodes: new Map([[code, 'atelier']]),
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

  const calls=[]
  p.on('request',r=>{const path=new URL(r.url()).pathname;if(path.startsWith('/api/'))calls.push(r.method()+' '+path)})
  await p.goto(s.origin)
  await click('连接账户中心')
  await p.getByLabel('工作室访问码').fill(code)
  assert.deepEqual(calls,[])
  await click('登录并查看账户')
  await see('已交付模型');await see('当前访问');await see(rewards?'积分余额：0':'积分未接入');await see('付费方案未接入');await see('账单未接入')
  assert.deepEqual(calls,['POST /api/session','GET /api/member-center'])
  await p.getByText('已交付模型',{exact:true}).scrollIntoViewIfNeeded()
  await p.screenshot({path:join(output,'08-live-member-center-390.png'),animations:'disabled'})
  if(rewards){
    await click('查看会员活动');await see('会员活动');await click('今日签到');await see('确认此操作')
    await click('不执行');await see('已取消，未提交。')
    assert.equal(calls.filter(x=>x.startsWith('POST /api/member-benefits/')&&!x.endsWith('/prepare')).length,0)
    await click('今日签到');await click('确认此操作');await see('今日已签到');await see('积分余额：1')
    await click('领取：联调体验券（无现金价值）');await click('确认此操作');await see('已领取')
    await click('刷新活动');await see('积分余额：1')
    await p.getByText('会员活动',{exact:true}).first().scrollIntoViewIfNeeded()
    await p.screenshot({path:join(output,'09-member-benefits-390.png'),animations:'disabled'})
  }
  await click('刷新账户资料');await see('已交付模型')
  const closed=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/session'&&r.request().method()==='DELETE'&&r.status()===204)
  await click('退出账户中心');await see('已清除本页账户信息。');await closed
  assert.equal(await p.getByText('当前访问',{exact:true}).count(),0)
  if(!rewards)assert.deepEqual(calls,['POST /api/session','GET /api/member-center','GET /api/member-center','DELETE /api/session'])
  else assert.equal(calls.filter(x=>x.startsWith('POST /api/member-benefits/')&&!x.endsWith('/prepare')).length,2)
  assert.deepEqual(external,[]);assert.deepEqual(exceptions,[])
  const result = {
    browser: b.version(),
    viewport: '390×844',
    requestsBeforeExplicitLogin: 0,
    authenticatedReads: calls.filter(x=>x.startsWith('GET /api/member')).length,
    rewardsSandbox: rewards,
    localAccountService: true,
    merchantPayments: 0,
    externalCalls: 0,
    errors: 0,
    realDevice: false,
  }
  writeFileSync(join(output, 'live-member-center.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result))
} finally {
  await b?.close()
  await s?.close()
  rmSync(temp, { recursive: true, force: true })
}
