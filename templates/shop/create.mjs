#!/usr/bin/env node
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
const template = dirname(fileURLToPath(import.meta.url))
const root = resolve(template,'../..')
const [target, mode='shop', ...extra] = process.argv.slice(2)
const usage = 'node templates/shop/create.mjs <新目录> [shop|member|orders|form|booking|dashboard]'
if (!target || !['shop','member','orders','form','booking','dashboard'].includes(mode) || extra.length) { console.error(usage);process.exit(2) }
const fieldNames = { form:'现场记录', booking:'预约意向', dashboard:'现场看板' }
const fieldMode = Object.hasOwn(fieldNames, mode)
const orderMode = mode === 'orders'
const deskSource = resolve(template,'../orders')
const source = fieldMode ? resolve(template,'../field') : orderMode ? deskSource : template
const name = fieldMode ? fieldNames[mode] : orderMode ? '样件交付台' : '山野制纸'
const slug = fieldMode ? 'field'+mode : orderMode ? 'orderdesk' : 'fieldpress'
const dest = resolve(target)
let owned = false, stage
try {
  // 独占目标名称，避免覆盖空目录、符号链接、其他用户文件或并行创建的项目。
  mkdirSync(dest); owned = true
  stage = mkdtempSync(join(dirname(dest),'.fieldpress-'))
  const app = join(stage,'app')
  const created = spawnSync(process.execPath,[join(root,'cli/index.mjs'),'create',app],{encoding:'utf8'})
  if (created.error || created.status !== 0) throw Error('基础模板创建失败：' + (created.error?.message ?? created.stderr.trim()))
  const sample = join(app,'examples/field-notes')
  const entry = join(sample,'pages/index')
  cpSync(join(source,'app'),entry,{recursive:true})
  if (fieldMode) {
    for(const file of ['adapter.ts','endpoint.ts','parts.native.tsx','parts.tsx','style.css']) cpSync(join(deskSource,'app',file),join(entry,file))
    const tab=mode==='form'?'inspection':mode
    writeFileSync(join(entry,'start.ts'),"export const initialView: 'dashboard'|'inspection'|'booking' = '"+tab+"'\n")
  } else if (!orderMode) writeFileSync(join(entry,'start.ts'),'export const startAtMember: boolean = ' + (mode === 'member') + '\n')
  const html = readFileSync(join(sample,'index.html'),'utf8').replace('项目手记 · SindreMobile',name+' · SindreMobile')
  writeFileSync(join(sample,'index.html'),html)
  writeFileSync(join(sample,'app.config.ts'),"export default defineAppConfig({ pages:['pages/index/index'], window:{ navigationBarTitleText:'"+name+"', navigationBarBackgroundColor:'#fbfaf6', navigationBarTextStyle:'black' } })\n")
  // 原生渲染采用独立 Expo 工具链；Taro 无需加载 React Native 类型。
  const config = join(app,'tsconfig.json'), ts = JSON.parse(readFileSync(config,'utf8'))
  ts.exclude = [...new Set([...(ts.exclude ?? []),'examples/**/*.native.tsx'])]
  writeFileSync(config, JSON.stringify(ts,null,2)+'\n')
  const manifest = join(app,'templates/expo/app.json')
  const expo = JSON.parse(readFileSync(manifest,'utf8'))
  Object.assign(expo.expo,{name,slug:slug+'-sample'})
  expo.expo.android.package='dev.sindremobile.'+slug; expo.expo.ios.bundleIdentifier='dev.sindremobile.'+slug
  writeFileSync(manifest,JSON.stringify(expo,null,2)+'\n')
  // 生成的是应用工程：用实际业务合同替换只适用于 50 行空白 starter 的示例测试。
  if(orderMode||fieldMode){
    mkdirSync(join(app,'demo'))
    for(const file of ['service.mjs','service.test.mjs']) cpSync(join(deskSource,file),join(app,'demo',file))
    writeFileSync(join(app,'tests/core.test.mjs'),"import '../demo/service.test.mjs'\n")
  } else {
    const suite = readFileSync(join(template,'contracts.mjs'),'utf8')
    writeFileSync(join(app,'tests/core.test.mjs'),suite + "\nimport * as model from '../examples/field-notes/pages/index/model.ts'\ncontracts(model)\n")
  }
  cpSync(join(source,'README.md'),join(app,'README.md'))
  for (const name of readdirSync(app)) cpSync(join(app,name),join(dest,name),{recursive:true,force:false,errorOnExist:true}); owned=false
  console.log('已创建 '+basename(dest)+'。进入后 bun install --frozen-lockfile && bun run dev。')
} catch (e) {
  if (owned && existsSync(dest) && lstatSync(dest).isDirectory()) { try { rmdirSync(dest) } catch {} }
  console.error(e.code==='EEXIST' ? '目标目录已存在，不会覆盖。' : e.message);process.exitCode=1
} finally {
  if (stage) rmSync(stage,{recursive:true,force:true})
}
