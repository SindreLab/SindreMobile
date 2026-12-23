import assert from 'node:assert/strict'
import { join } from 'node:path'

/** 真实消费页面：不读私有图像，不拟造绘图方法；用户点击位置由浏览器自己投影到图像。 */
export async function checkImageAnnotator(page,evidence) {
  const open=page.getByRole('button',{name:'打开标注'}),close=page.getByRole('button',{name:'收起图像'})
  let fail=true
  await page.route('**/part-reference.svg',route=>fail?route.fulfill({status:503,body:'temporary'}):route.continue())
  await open.click()
  const retry=page.getByRole('button',{name:'重试图像'})
  await retry.waitFor();assert.equal(await page.locator('.sm-mark-overlay').count(),0)
  fail=false;await retry.click()
  const canvas=page.getByLabel('偏心衬套标定图标注画布'),editor=page.getByRole('region',{name:'偏心衬套标定图标注工具'})
  await canvas.waitFor();await canvas.scrollIntoViewIfNeeded()
  const readout=editor.getByRole('status'),undo=editor.getByRole('button',{name:'撤销'}),redo=editor.getByRole('button',{name:'重做'})
  assert.ok(await undo.isDisabled() && await redo.isDisabled())
  const xy=async p=>canvas.evaluate((el,[x,y])=>{
    const pt=el.createSVGPoint();pt.x=x;pt.y=y
    const q=pt.matrixTransform(el.getScreenCTM());return {x:q.x,y:q.y}
  },p)
  async function clickPixel(p){const q=await xy(p);await page.mouse.click(q.x,q.y)}
  const rect=await canvas.boundingBox();const origin=await xy([0,0])
  const letterbox=origin.y>rect.y+4?{x:rect.x+rect.width/2,y:rect.y+1}:{x:rect.x+1,y:rect.y+rect.height/2}
  assert.ok(origin.y>rect.y+4 || origin.x>rect.x+4,'需要真实黑边来验命中')
  await page.mouse.click(letterbox.x,letterbox.y);assert.ok(await undo.isDisabled())
  await clickPixel([128,200]);await editor.getByRole('button',{name:'取消起点'}).waitFor()
  await clickPixel([448,200]);await page.getByRole('heading',{name:'标定参考图 · 1 项'}).waitFor()
  const length=parseFloat((await readout.locator('strong').innerText()).split(' ')[0])
  assert.ok(Math.abs(length-20)<.25,'原图 320 px × 0.0625 mm/px 应约为 20 mm，实测 '+length)
  assert.equal(await canvas.locator('line').count(),1)
  const points=editor.getByRole('button',{name:'标记点'})
  await points.click();await clickPixel([368,118]);await page.getByRole('heading',{name:'标定参考图 · 2 项'}).waitFor()
  assert.equal(await canvas.locator('circle').count(),3)
  await page.screenshot({path:join(evidence,'image-annotator-light-390.png')})
  await undo.click();assert.equal(await canvas.locator('circle').count(),2)
  await redo.click();assert.equal(await canvas.locator('circle').count(),3)
  await undo.click();await clickPixel([368,130]);assert.ok(await redo.isDisabled(),'新编辑应清除重做分支')
  await close.click();await open.click();await canvas.waitFor()
  assert.equal(await canvas.locator('circle').count(),3,'宿主通过公开 initialMarks/onChange 保留已提交的标记')
  await canvas.focus();await page.keyboard.press('Enter');await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Shift+ArrowRight');await page.keyboard.press('Enter')
  assert.equal(await readout.locator('strong').innerText(),'1.25 mm')
  await page.keyboard.press('Enter');await page.keyboard.press('Escape')
  assert.equal(await editor.getByRole('button',{name:'取消起点'}).count(),0)
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});await page.setViewportSize({width:320,height:740})
  await canvas.scrollIntoViewIfNeeded()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.ok(await editor.locator('button').evaluateAll(els=>els.every(e=>e.getBoundingClientRect().height>=44)))
  await page.screenshot({path:join(evidence,'image-annotator-dark-320.png')})
  await close.click();await page.unroute('**/part-reference.svg')
  await page.emulateMedia({colorScheme:'light',reducedMotion:'no-preference'});await page.setViewportSize({width:390,height:844})
  return {synthetic:true,sourcePixels:[640,400],spacingMmPerPixel:.0625,pointerMm:length,exactKeyboardMm:1.25,
    ignoredLetterbox:true,undoRedo:true,reopenRetained:true,networkFailureRetry:true,viewport:['390×844','320×740']}
}
