/** 验收生成工程而非重写一张展示页。只运行本机静态资源、示例 UI 与合成草稿，无需账号。 */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, resolve, sep } from 'node:path'
const [project, out] = process.argv.slice(2)
if (!project || !out) throw Error('node templates/shop/qa.mjs <构建过的工程> <截图目录>')
const { chromium } = createRequire(new URL('../../qa/package.json',import.meta.url))('playwright-core')
const dist = resolve(project,'dist/h5'), output=resolve(out)
assert.ok(existsSync(join(dist,'index.html')),'先构建 H5')
mkdirSync(output,{recursive:true})
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'}
const http=createServer((req,res)=>{
  try {
    const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname)
    const target=resolve(dist,'.'+(path==='/'?'/index.html':path))
    if (!target.startsWith(dist+sep)||!statSync(target).isFile()) throw Error()
    res.writeHead(200,{'Content-Type':types[extname(target)]??'application/octet-stream'});createReadStream(target).pipe(res)
  } catch {res.writeHead(404).end()}
})
http.listen(0,'127.0.0.1');await once(http,'listening')
const origin='http://127.0.0.1:'+http.address().port
let browser
try {
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined})
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true,colorScheme:'light',locale:'zh-CN',reducedMotion:'reduce'})
  const page=await context.newPage(), errors=[], external=[], images=[]
  page.setDefaultTimeout(6500)
  page.on('pageerror',e=>errors.push(e.message))
  await context.route('**/*',async route=>{
    const url=route.request().url();if(url.startsWith(origin)||url.startsWith('data:')) return route.continue()
    external.push(url);await route.abort()
  })
  const btn=(name)=>page.getByRole('button',{name,exact:true})
  const text=(value)=>page.getByText(value,{exact:true}).first()
  const has=async value=>await text(value).waitFor({state:'visible'})
  const key='sindremobile.kv.example.fieldpress.draft.v1'
  const shot=async name=>{await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:join(output,name+'.png'),animations:'disabled'});images.push(name+'.png')}
  const widthOK=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'页面出现横向溢出')
  await page.goto(origin);await btn('查看山脊方格本').waitFor()
  await page.waitForFunction(()=>[...document.querySelectorAll('.fp-thumb,.fp-cover-img')].length===4)
  await page.waitForLoadState('networkidle');await widthOK()
  const cover=await page.locator('.fp-cover').boundingBox();assert.ok(cover.height>=90 && cover.height<=180,'封面比例异常：'+cover.height)
  await shot('catalog-light-390x844')
  await btn('搜索 / 筛选').click();await btn('卡片').click()
  assert.equal(await page.locator('.fp-row').count(),1)
  await page.getByRole('textbox',{name:'搜索选物'}).fill('无此商品');await has('没有匹配的纸品')
  await btn('清除筛选').click();assert.equal(await page.locator('.fp-row').count(),3)
  await btn('收起筛选').click();await btn('查看沙丘索引卡').click()
  await btn('增加沙丘索引卡').click();await btn('加入清单').click();await has('合计　¥49')
  await page.evaluate(k=>{const original=Storage.prototype.setItem;globalThis.restoreShopStore=()=>{Storage.prototype.setItem=original};Storage.prototype.setItem=function(key,...args){if(key===k) throw new Error('模拟配额不足');return original.call(this,key,...args)}},key)
  await btn('保存本机草稿').click();await has('无法保存草稿。清单仍在本页，可以重试。')
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),null)
  await page.evaluate(()=>globalThis.restoreShopStore())
  await btn('保存本机草稿').click();await has('草稿已保存在本机。未下单、未扣款。')
  let raw=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key)
  assert.deepEqual(raw,{version:1,lines:[{id:'dune',qty:2}]})
  await page.reload();await btn('清单 · 2').click();await has('合计　¥49')
  await shot('draft-restored-390x844')
  await btn('会员').click();await btn('会员示例').click();await has('纸友会员 · 示例')
  await page.emulateMedia({colorScheme:'dark'});await page.setViewportSize({width:360,height:800});await widthOK()
  await shot('member-dark-360x800')
  await btn('权益说明').click();await has('展示不等于授权');await btn('访客示例').click();await has('尚无会员权益')
  await btn('清单 · 2').click();await btn('移除沙丘索引卡').click();await btn('保存本机草稿').click()
  await has('草稿已保存在本机。未下单、未扣款。');await page.reload();await btn('清单').click();await has('清单还是空的')
  await page.evaluate(k=>localStorage.setItem(k,'{"version":0,"retained":true}'),key);await page.reload();await btn('清单').click();await has('本机草稿不可用')
  await btn('继续选物').click();await btn('查看潮线口袋本').click();await btn('加入清单').click();await has('合计　¥16')
  assert.equal(await btn('保存本机草稿').count(),0);assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),'{"version":0,"retained":true}')
  assert.deepEqual(errors,[]);assert.deepEqual(external,[])
  const result={browser:browser.version(),physicalDevice:false,networkOutsideLoopback:external.length,pageErrors:errors.length,images,
    passed:['目录及图片','筛选与无结果恢复','商品→数量→清单','写失败后重试','刷新恢复草稿','会员状态和权益说明','删空保存恢复','旧草稿损坏不覆盖','深色窄屏无横溢']}
  writeFileSync(join(output,'report.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result))
} finally {await browser?.close();http.close()}
