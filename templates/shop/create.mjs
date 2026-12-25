#!/usr/bin/env node
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { createProject } from '../../cli/create-project.mjs'
import { dirname, join, resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
const template = dirname(fileURLToPath(import.meta.url))
const root = resolve(template,'../..')
const spokes={chat:'当面聊天',transfer:'当面传文件',assistant:'工作区助手',camera:'相机识别',device:'附近设备',map:'地图路线',media:'音视频工作台',tools:'长度换算'}
const usage='node cli/index.mjs create <新目录> --template <shop|member|orders|form|booking|dashboard|chat|transfer|assistant|camera|device|map|media|tools>'
/** 在当前进程生成业务工程；不重复启动 Node，直接返回底层复制错误。 */
export function createTemplate(target, mode='shop') {
  if (!target || !['shop','member','orders','form','booking','dashboard',...Object.keys(spokes)].includes(mode)) throw Error(usage)
  const fieldNames = { form:'现场记录', booking:'预约意向', dashboard:'现场看板' }
  const fieldMode = Object.hasOwn(fieldNames, mode)
  const orderMode = mode === 'orders'
  const deskSource = resolve(template,'../orders')
  const spoke = Object.hasOwn(spokes,mode)
  const source = spoke ? resolve(template,'../capabilities') : fieldMode ? resolve(template,'../field') : orderMode ? deskSource : template
  const name = spoke ? spokes[mode] : fieldMode ? fieldNames[mode] : orderMode ? '样件交付台' : '山野制纸'
  const slug = spoke ? 'tool'+mode : fieldMode ? 'field'+mode : orderMode ? 'orderdesk' : 'fieldpress'
  const dest = resolve(target)
  let owned = false, stage
  try {
    // 独占目标名称，避免覆盖空目录、符号链接、其他用户文件或并行创建的项目。
    mkdirSync(dest); owned = true
    stage = mkdtempSync(join(dirname(dest),'.fieldpress-'))
    const app = join(stage,'app')
    createProject(app, { quiet: true })
    const sample = join(app,'examples/field-notes')
    const entry = join(sample,'pages/index')
    if(spoke){
      if(mode==='chat'||mode==='transfer'){
        cpSync(join(source,'nearby.tsx'),join(entry,'index.tsx'))
        for(const name of ['LongText.tsx','LongText.native.tsx','selected.ts','selected.native.ts'])cpSync(join(source,name),join(entry,name))
        writeFileSync(join(entry,'view.ts'),'export const initialFiles: boolean = '+(mode==='transfer')+'\n')
      }else if(mode==='assistant'){for(const n of ['adapter.ts','endpoint.ts','parts.tsx','parts.native.tsx','style.css'])cpSync(join(deskSource,'app',n),join(entry,n));cpSync(join(source,'assistant.tsx'),join(entry,'index.tsx'))}
      else if(mode==='map'){
        cpSync(join(source,'map.tsx'),join(entry,'index.tsx'));cpSync(join(source,'MapDataPanel.tsx'),join(entry,'MapDataPanel.tsx'))
        for(const n of ['adapter.ts','endpoint.ts','parts.tsx','parts.native.tsx','style.css'])cpSync(join(deskSource,'app',n),join(entry,n))
      }
      else if(mode==='camera')cpSync(join(root,'examples/camera/index.tsx'),join(entry,'index.tsx'))
      else if(mode==='media'){
        const file=readFileSync(join(root,'examples/media/MediaCheck.tsx'),'utf8')
        const from='<Group title="视频"><VideoPlayer src="/fixtures/check.mp4" title="合成测试片" /></Group>'
        if(!file.includes(from))throw Error('媒体示例入口变更，请先更新模板。')
        writeFileSync(join(entry,'index.tsx'),"import {LocalVideo} from './LocalVideo'\n"+file.replace(from,'<LocalVideo/>').replace('Group, Screen, AudioRecorder, VideoPlayer','Screen, AudioRecorder').replace('audio, VideoPlayer, type Clip','audio, type Clip'))
        cpSync(join(source,'LocalVideo.tsx'),join(entry,'LocalVideo.tsx'))
      }else{cpSync(join(source,mode+'.tsx'),join(entry,'index.tsx'));if(mode==='tools')cpSync(join(source,'length.ts'),join(entry,'length.ts'))}
    }else cpSync(join(source,'app'),entry,{recursive:true})
    if(mode==='shop'||mode==='member'){
      // 选填的真实会员中心与原商城 UI 的 parts 分开放；未点击时不联系任何服务器。
      const biz=join(entry,'workspace');mkdirSync(biz)
      for(const n of ['adapter.ts','endpoint.ts','parts.tsx','parts.native.tsx','style.css'])cpSync(join(deskSource,'app',n),join(biz,n))
    }
    if (fieldMode) {
      for(const file of ['adapter.ts','endpoint.ts','parts.native.tsx','parts.tsx','style.css']) cpSync(join(deskSource,'app',file),join(entry,file))
      const tab=mode==='form'?'inspection':mode
      writeFileSync(join(entry,'start.ts'),"export const initialView: 'dashboard'|'inspection'|'booking' = '"+tab+"'\n")
    } else if (!orderMode && !spoke) writeFileSync(join(entry,'start.ts'),'export const startAtMember: boolean = ' + (mode === 'member') + '\n')
    const html = readFileSync(join(sample,'index.html'),'utf8').replace('项目手记 · SindreMobile',name+' · SindreMobile')
    writeFileSync(join(sample,'index.html'),html)
    writeFileSync(join(sample,'app.config.ts'),"export default defineAppConfig({ pages:['pages/index/index'], window:{ navigationBarTitleText:'"+name+"', navigationBarBackgroundColor:'#fbfaf6', navigationBarTextStyle:'black' } })\n")
    // 原生渲染采用独立 Expo 工具链；Taro 无需加载 React Native 类型。
    const config = join(app,'tsconfig.json'), ts = JSON.parse(readFileSync(config,'utf8'))
    ts.exclude = [...new Set([...(ts.exclude ?? []),'examples/**/*.native.tsx','examples/**/*.native.ts'])]
    writeFileSync(config, JSON.stringify(ts,null,2)+'\n')
    const manifest = join(app,'templates/expo/app.json')
    const expo = JSON.parse(readFileSync(manifest,'utf8'))
    Object.assign(expo.expo,{name,slug:slug+'-sample'})
    expo.expo.android.package='dev.sindremobile.'+slug; expo.expo.ios.bundleIdentifier='dev.sindremobile.'+slug
    writeFileSync(manifest,JSON.stringify(expo,null,2)+'\n')
    // 生成的是应用工程：用实际业务合同替换只适用于 50 行空白 starter 的示例测试。
    if(orderMode||fieldMode||mode==='assistant'||mode==='map'){
      mkdirSync(join(app,'demo'))
      for(const file of ['service.mjs','member-benefits.mjs','assistant.mjs','service.test.mjs']) cpSync(join(deskSource,file),join(app,'demo',file))
      if(mode==='map'){
        cpSync(join(root,'tests/map-data.test.mjs'),join(app,'tests/map-data.test.mjs'));cpSync(join(root,'tests/map-template.test.mjs'),join(app,'tests/map-template.test.mjs'))
        writeFileSync(join(app,'tests/core.test.mjs'),"import './map-data.test.mjs'\nimport './map-template.test.mjs'\nimport '../demo/service.test.mjs'\n")
      }else writeFileSync(join(app,'tests/core.test.mjs'),"import '../demo/service.test.mjs'\n")
    } else if(spoke){
      // 任何模板都保留同一基础组件/SDK，不把商城合同移植到无关示例。
      const checks={chat:'nearby',transfer:'nearby',device:'ble-gatt',camera:'camera-media',media:'media',map:'map-template'}
      const suite=mode==='tools'?join(source,'length.contract.mjs'):join(root,'tests',checks[mode]+'.test.mjs')
      cpSync(suite,join(app,'tests/core.test.mjs'))
    } else {
      mkdirSync(join(app,'demo'))
      for(const n of ['service.mjs','member-benefits.mjs','assistant.mjs','service.test.mjs'])cpSync(join(deskSource,n),join(app,'demo',n))
      cpSync(join(root,'tests/member-center.test.mjs'),join(app,'tests/member-center.test.mjs'))
      const suite = readFileSync(join(template,'contracts.mjs'),'utf8')
      writeFileSync(join(app,'tests/core.test.mjs'),suite + "\nimport * as model from '../examples/field-notes/pages/index/model.ts'\ncontracts(model)\nimport './member-center.test.mjs'\n")
    }
    cpSync(join(source,'README.md'),join(app,'README.md'))
    for (const name of readdirSync(app)) cpSync(join(app,name),join(dest,name),{recursive:true,force:false,errorOnExist:true}); owned=false
    console.log('已创建 '+basename(dest)+'。进入后 bun install --frozen-lockfile && bun run dev。')
  } catch (e) {
    if (owned && existsSync(dest) && lstatSync(dest).isDirectory()) { try { rmdirSync(dest) } catch {} }
    throw Error(e.code==='EEXIST' ? '目标目录已存在，不会覆盖。' : e.message, { cause: e })
  } finally {
    if (stage) rmSync(stage,{recursive:true,force:true})
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [target, mode='shop', ...extra] = process.argv.slice(2)
  try {
    if (extra.length) throw Error(usage)
    createTemplate(target, mode)
  } catch (e) { console.error(e.message); process.exitCode = 1 }
}
