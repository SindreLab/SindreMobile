import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

// 直接验收生产静态产物，不需凭证/公网。仅在本机随机端口提供 dist/h5 下的文件。
const dist = fileURLToPath(new URL('../dist/h5/', import.meta.url))
const server = createServer((req,res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    const target = resolve(dist, '.' + (path === '/' ? '/index.html' : path))
    if (!target.startsWith(resolve(dist) + sep) || !statSync(target).isFile()) throw Error()
    const type = { '.html':'text/html; charset=utf-8', '.js':'application/javascript', '.css':'text/css' }[extname(target)]
    res.writeHead(200, { 'Content-Type':type || 'application/octet-stream' }); createReadStream(target).pipe(res)
  } catch { res.writeHead(404).end() }
})
server.listen(0,'127.0.0.1'); await once(server,'listening')
let browser
try {
  browser = await chromium.launch({ executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined })
  const page = await browser.newPage({ viewport:{width:390,height:844}, deviceScaleFactor:2, hasTouch:true, reducedMotion:'reduce' })
  const errors = []; page.on('pageerror',error => errors.push(error.message))
  let release, releaseMalformed, seenMalformed, calls = 0
  const firstPending = new Promise(done => { release = done })
  const nextPending = new Promise(done => { releaseMalformed = done })
  const secondRequest = new Promise(done => { seenMalformed = done })
  await page.route('https://api.github.com/repos/SindreYang/SindreMobile/commits*', async route => {
    const step = ++calls
    if (step === 1) await firstPending
    if (step === 2) { seenMalformed(); await nextPending }
    const status = step === 1 ? 503 : 200
    const json = step === 2 ? {wrong:true} : [{sha:'1234567',commit:{message:'浏览器回归记录'}}]
    await route.fulfill({status,json,headers:{'Access-Control-Allow-Origin':'*'}})
  })
  await page.goto('http://127.0.0.1:' + server.address().port)
  const loading = page.getByRole('button', {name:'正在刷新…'})
  await loading.waitFor(); assert.ok(await loading.isDisabled()); assert.equal(await loading.getAttribute('aria-busy'),'true')
  // Compare layout in the same local coordinate space, before focus/scroll from later manual-input tests.
  const groupY = () => page.getByRole('heading',{name:'采集编号'}).evaluate(el =>
    el.getBoundingClientRect().top - el.closest('.sm-shell').getBoundingClientRect().top)
  const baseline = await groupY()
  async function assertStable(phase) {
    const actual = await groupY()
    assert.ok(Math.abs(actual-baseline) <= 8, `${phase}: input offset ${baseline.toFixed(1)} → ${actual.toFixed(1)} CSS px`)
  }
  await page.getByRole('heading',{level:1,name:'项目手记'}).waitFor()
  await page.getByRole('status').filter({hasText:'正在获取更新…'}).waitFor()
  release()
  const retry = page.getByRole('button',{name:'重试'})
  await retry.waitFor(); await assertStable('503'); assert.equal(calls,1)
  await page.keyboard.press('Tab'); assert.ok(await retry.evaluate(el => el === document.activeElement))
  await page.keyboard.press('Enter')
  await Promise.race([secondRequest,page.waitForTimeout(10000).then(() => { throw Error('键盘重试没有发出第二次请求') })])
  await loading.waitFor(); releaseMalformed(); await retry.waitFor()
  await retry.click()
  await page.getByText('浏览器回归记录',{exact:true}).waitFor(); await assertStable('已加载')
  assert.equal(calls,3,'首请求 + 每次显式重试各一次')
  const refresh = page.getByRole('button',{name:'刷新更新'})
  await refresh.focus(); await page.keyboard.press('Tab')
  const input = page.getByLabel('可扫码，也可手动输入')
  assert.ok(await input.evaluate(el => el === document.activeElement))
  await input.fill('QA-204'); await page.keyboard.press('Tab')
  const scan = page.getByRole('button',{name:'扫码填入'})
  assert.ok(await scan.evaluate(el => el === document.activeElement))
  await page.keyboard.press('Space')
  await page.getByText('此平台暂不支持扫码，可手动输入编号。',{exact:true}).waitFor()
  assert.equal(await input.inputValue(),'QA-204'); assert.ok(await refresh.isEnabled())
  assert.ok(await page.getByRole('status').filter({hasText:'此平台暂不支持扫码，可手动输入编号。'}).isVisible())
  for (const colorScheme of ['light','dark']) {
    await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
    for (const width of [320,390,1280]) {
      await page.setViewportSize({width,height:844})
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      for (const control of [refresh,input,scan]) {
        const box = await control.boundingBox()
        assert.ok(box.height >= 44 && box.height <= 54 && box.width >= 44,'触区不得缩小或随桌面等比放大')
      }
      assert.ok(await refresh.evaluate(el => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)'))
    }
  }
  await page.setViewportSize({width:390,height:844}); await scan.scrollIntoViewIfNeeded()
  const before = await scan.evaluate(el => getComputedStyle(el).backgroundColor)
  const box = await scan.boundingBox(); const cdp = await page.context().newCDPSession(page)
  const touch = (type,points) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points})
  await touch('touchStart',[{x:box.x+box.width/2,y:box.y+box.height/2}]);
  await page.waitForFunction(color => getComputedStyle(document.querySelector('.sm-group-panel .sm-action')).backgroundColor !== color,before)
  assert.equal(await scan.evaluate(el => getComputedStyle(el).transform),'none','减动效时保留按压色，不缩放')
  await touch('touchCancel',[])
  await page.waitForFunction(color => getComputedStyle(document.querySelector('.sm-group-panel .sm-action')).backgroundColor === color,before)
  await cdp.detach()
  assert.deepEqual(errors,[]); console.log('通过：H5 生产产物 503/无效数据/恢复、加载、键盘、扫码降级和窄屏，受控请求数 =',calls)
} finally { try { await browser?.close() } finally { server.closeAllConnections(); server.close() } }
