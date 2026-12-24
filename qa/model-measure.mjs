import assert from 'node:assert/strict'
import {join} from 'node:path'

/** 通过业务示例真实鼠标拾取合成模型，不从 ThreeViewer 私有状态造测量结果。 */
export async function checkSurfaceMeasure(page,canvas,evidence) {
  await page.getByRole('button',{name:'表面测距'}).click()
  async function tap(x,y){await canvas.scrollIntoViewIfNeeded();const b=await canvas.boundingBox();await page.mouse.click(b.x+b.width*x,b.y+b.height*y)}
  await tap(.02,.02)
  await page.getByRole('status').filter({hasText:'未命中模型表面'}).waitFor()
  const tries=[[.35,.5],[.66,.48],[.60,.62],[.38,.54],[.42,.44],[.47,.63],[.39,.57],[.63,.49],[.54,.52],[.62,.57],[.57,.43],[.50,.44]]
  let result=''
  for(const p of tries){
    await tap(...p)
    result=(await page.locator('.sm-mark-tools [role=status]').innerText()).trim()
    if(result.includes('直线距离'))break
  }
  assert.match(result,/直线距离：[\d.]+ mm/,'两个有效命中应输出原模型单位的直线距离')
  const amount=Number(result.match(/[\d.]+/)[0])
  const note=await page.locator('.sm-entry').filter({hasText:'测量端点'}).locator('.sm-note').innerText()
  const points=[...note.matchAll(/\(([^)]+)\)/g)].map(m=>m[1].split(',').map(Number))
  assert.equal(points.length,2)
  for(const p of points){assert.equal(p.length,3);assert.ok(Math.abs(p[0])<=16.00001&&Math.abs(p[1])<=11.00001&&Math.abs(p[2])<=2.8001)}
  const distance=Math.hypot(...points[0].map((v,i)=>v-points[1][i]))
  assert.ok(amount>0&&Math.abs(distance-amount)<.019)
  await page.screenshot({path:join(evidence,'surface-ruler-light-390.png')})
  await page.getByRole('button',{name:'清除测量'}).click()
  await page.getByRole('status').filter({hasText:'点选模型表面的起点'}).waitFor()
  await page.getByRole('button',{name:'返回旋转'}).click()
  await page.getByRole('button',{name:'打开平移副本'}).click()
  await page.getByRole('status').filter({hasText:'副本整体沿 X 轴平移 1 mm'}).waitFor()
  await page.getByRole('status').filter({hasText:'768 个三角面'}).waitFor()
  await page.getByRole('button',{name:'查看原始模型'}).click()
  await page.getByRole('status').filter({hasText:'768 个三角面'}).waitFor()
  return {distance:amount,unit:'mm',callbackMatches:true,missOnBackground:true,editedCopyFaces:768}
}
