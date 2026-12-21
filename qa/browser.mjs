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
  const page = await browser.newPage({ viewport:{width:390,height:844}, deviceScaleFactor:2, isMobile:true, hasTouch:true, reducedMotion:'reduce' })
  const errors = []; page.on('pageerror',error => errors.push(error.message))
  let calls = 0
  const held = new Map([1,2,4,7].map(step => [step,Promise.withResolvers()]))
  const seenMalformed = Promise.withResolvers()
  const stamp = '2026-12-20T15:40:34Z'
  const entries = [
    {sha:'c429a821ad2f',commit:{message:'适配深色主题下的输入与状态提示',committer:{date:stamp}}},
    {sha:'a7dc635d1981',commit:{message:'项目手记：列表加载、失败重试和编号采集'}},
    {sha:'412f0cdd91b4',commit:{message:'Keep the update list readable with long text and small screens',
      committer:{date:'2026-02-30T09:00:00Z'}}}
  ]
  const restored = [{sha:'8b43c70a94fe',commit:{message:'服务恢复后取得的记录',committer:{date:'2026-12-21T10:24:00Z'}}}]
  await page.route('https://api.github.com/repos/SindreYang/SindreMobile/commits*', async route => {
    const step = ++calls
    if (step === 2) seenMalformed.resolve()
    await held.get(step)?.promise
    const status = step === 1 || step === 4 ? 503 : 200
    const json = step === 2 ? {wrong:true} : step === 3 ? entries : step === 5 ? restored : []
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
  assert.ok(await page.getByRole('main').isVisible())
  const input = page.getByRole('textbox',{name:'编号'})
  const scan = page.getByRole('button',{name:'扫码填入'})
  const tabTo = async control => {
    await page.keyboard.press('Tab')
    assert.ok(await control.evaluate(el => el === document.activeElement))
  }
  await page.getByRole('status').filter({hasText:'正在获取更新…'}).waitFor()
  // 模拟 Taro 的宿主 block 样式尚未注入；实例只靠自己的 CSS 也要稳定。
  const delayedHostStyle = await page.addStyleTag({content:'taro-view-core:is(taro-view-core):where(.sm-shell,.sm-group) { display: inline; }'})
  try {
    const blocks = await page.locator('.sm-group-panel').evaluate(el =>
      [el.closest('.sm-shell'),el].map(node=>getComputedStyle(node).display))
    assert.deepEqual(blocks,['block','block'],'页壳和分组在平台 host 样式注入前也必须是块级')
    await assertStable('平台 View 样式延迟')
  } finally { await delayedHostStyle.evaluate(el=>el.remove()) }
  held.get(1).resolve()
  const retry = page.getByRole('button',{name:'重试'})
  await retry.waitFor(); await assertStable('503'); assert.equal(calls,1)
  await tabTo(input); await tabTo(scan); await tabTo(retry)
  await page.keyboard.press('Enter')
  await Promise.race([seenMalformed.promise,page.waitForTimeout(10000).then(() => { throw Error('键盘重试没有发出第二次请求') })])
  await loading.waitFor(); held.get(2).resolve(); await retry.waitFor()
  await retry.click()
  await page.getByText('412f0cd',{exact:true}).waitFor(); await assertStable('已加载')
  assert.equal(calls,3,'首请求 + 每次显式重试各一次')
  const list = page.locator('.sm-group-list')
  const date = list.locator('time')
  assert.equal(await date.count(),1,'仅有效的来源日期可展示，缺值和不存在的日期都不补')
  assert.equal(await date.getAttribute('datetime'),stamp)
  assert.equal(await date.textContent(),'2026-12-20')
  const refresh = page.getByRole('button',{name:'刷新更新'})
  await input.focus(); await input.fill('QA-204'); await tabTo(scan)
  await page.keyboard.press('Space')
  await page.getByText('此平台暂不支持扫码，可手动输入编号。',{exact:true}).waitFor()
  assert.equal(await input.inputValue(),'QA-204'); assert.ok(await refresh.isEnabled())
  assert.ok(await page.getByRole('status').filter({hasText:'此平台暂不支持扫码，可手动输入编号。'}).isVisible())
  for (const colorScheme of ['light','dark']) {
    await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
    const themeColor = await page.locator('meta[name="theme-color"]').evaluateAll(tags =>
      tags.find(tag => !tag.media || matchMedia(tag.media).matches)?.content)
    assert.equal(themeColor,colorScheme === 'dark' ? '#151820' : '#ffffff', 'H5 浏览器主题与页面配色同调')
    for (const width of [320,390,1280]) {
      await page.setViewportSize({width,height:width === 320 ? 640 : 844})
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      for (const control of [refresh,input,scan]) {
        const box = await control.boundingBox()
        assert.ok(box.height >= 44 && box.height <= 54 && box.width >= 44,'触区不得缩小或随桌面等比放大')
      }
      const field = await input.boundingBox(), button = await scan.boundingBox()
      assert.ok(Math.abs(field.y-button.y) < 2 && field.x+field.width < button.x,
        '手机上编号与扫码并排，且触区不相互覆盖')
      assert.ok(button.y+button.height < (width === 320 ? 640 : 844),'扫码不得落到首屏外')
      assert.ok(await page.getByText('412f0cd',{exact:true}).evaluate(el => {
        const meta = el.parentElement.getBoundingClientRect()
        const title = el.parentElement.previousElementSibling.getBoundingClientRect()
        const style = getComputedStyle(el.parentElement.previousElementSibling)
        return Math.abs(meta.left-title.left) < 1 && meta.top >= title.bottom && parseFloat(style.fontSize) >= 16
      }), '活动标题与短哈希同轴，正文保持可读')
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
  // 先读成功再触发一次真 HTTP 503：在等待和报错时逐条保留，不移动编号入口。
  const oldRows = await list.locator('.sm-entry-title').allTextContents()
  await refresh.click(); await loading.waitFor()
  assert.ok(await loading.isDisabled())
  assert.deepEqual(await list.locator('.sm-entry-title').allTextContents(),oldRows)
  held.get(4).resolve()
  await list.getByRole('status').filter({hasText:'刷新失败，仍显示上次的记录。'}).waitFor()
  assert.deepEqual(await list.locator('.sm-entry-title').allTextContents(),oldRows)
  assert.equal(await date.getAttribute('datetime'),stamp)
  assert.equal(await input.inputValue(),'QA-204')
  await assertStable('已加载后刷新失败'); assert.equal(calls,4)
  await retry.click()
  await list.getByText('服务恢复后取得的记录',{exact:true}).waitFor()
  assert.equal(await list.locator('.sm-entry-title').count(),1,'恢复后只显示新响应')
  assert.equal(await date.textContent(),'2026-12-21')
  assert.equal(calls,5); assert.equal(await input.inputValue(),'QA-204')

  const empty = list.getByRole('status').filter({hasText:'还没有提交记录'})
  await refresh.click(); await empty.waitFor()
  assert.equal(await date.count(),0)
  await assertStable('空列表'); assert.equal(calls,6)
  await refresh.click(); await loading.waitFor()
  assert.ok(await empty.isVisible(),'已确认的空列表刷新时不跳回首次加载提示')
  assert.equal(await list.getByText('正在获取更新…',{exact:true}).count(),0)
  held.get(7).resolve()
  await refresh.waitFor(); await assertStable('空列表再刷新')
  assert.equal(calls,7,'每次显式刷新或重试只发一个请求')
  assert.equal(await input.inputValue(),'QA-204','刷新或空列表不得清掉已填写编号')
  assert.deepEqual(errors,[]); console.log('通过：日期有值/缺值/无效、已加载后503保留/恢复、稳定空态、扫码降级、键盘和窄屏；请求数 =',calls)
} finally { try { await browser?.close() } finally { server.closeAllConnections(); server.close() } }
