import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { resolve, extname, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const require=createRequire(import.meta.url)
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const {sourceAliases}=require('../config/public-entries.cjs')
const {exports:entries}=require('../package.json')
test('Taro 使用全部真实包导出，选择平台文件，无效路径和 Node-only 不混入',()=>{
  for(const platform of ['h5','weapp']){
    const aliases=sourceAliases(root,entries,platform)
    for(const [key,entry] of Object.entries(entries)){
      let target=entry
      while(target&&typeof target==='object')target=target[platform]??target.browser??target.import??target.default
      const name=key==='.'?'sindremobile':'sindremobile/'+key.slice(2)
      if(target===undefined){assert.equal(aliases[name],undefined);continue}
      const absolute=resolve(root,target),ext=extname(absolute)
      const specialized=absolute.slice(0,-ext.length)+'.'+platform+ext
      assert.equal(aliases[name],existsSync(specialized)?specialized:absolute,name)
      assert.ok(existsSync(aliases[name]),name)
      assert.doesNotMatch(aliases[name],/\.native\.[jt]sx?$/)
    }
    assert.equal(Object.keys(aliases).at(-1),'sindremobile')
    assert.equal(aliases['sindremobile/ai/vision-web'],resolve(root,'src/ai/vision/web-tasks.ts'))
    assert.equal(aliases['sindremobile/ai/models-web'],resolve(root,'src/ai/models/web-store.ts'))
    assert.equal(aliases['sindremobile/ai/trackers'],resolve(root,platform==='weapp'?'src/ai/vision/trackers.weapp.tsx':'src/ai/vision/trackers.tsx'))
    assert.equal(aliases['sindremobile/connect/https-host'],undefined)
  }
  assert.throws(()=>sourceAliases(root,{'.':'./src/../README.md'},'h5'),/无效/)
  assert.throws(()=>sourceAliases(root,{'.':'./src/missing-file.test.ts'},'h5'),/缺少/)
})
