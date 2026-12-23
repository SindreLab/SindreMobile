/** 对生成应用的同一份业务页做两端 Hermes 解析，不将 bundle 当作真机测试。 */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {exportNativeBundle,nativeEnvironment,prepareNativeProject} from '../../cli/native.mjs'
const root=resolve(process.argv[2]), work=mkdtempSync(join(tmpdir(),'sm-shop-hermes-'))
try {
  const env=nativeEnvironment(), host=join(work,'app'), expo=prepareNativeProject(root,host,env,{install:false})
  for (const platform of ['android','ios']) {
    const out=join(work,platform);exportNativeBundle(host,expo,platform,out,env)
    const name=JSON.parse(readFileSync(join(out,'metadata.json'),'utf8')).fileMetadata[platform].bundle
    assert.match(name,/\.hbc$/);const map=JSON.parse(readFileSync(join(out,name+'.map'),'utf8'))
    for(const file of ['examples/field-notes/pages/index/index.tsx','examples/field-notes/pages/index/model.ts','examples/field-notes/pages/index/parts.native.tsx','src/storage/index.native.ts','src/ui/index.native.tsx']){
      const i=map.sources.findIndex(s=>s.replaceAll('\\','/').endsWith(file));assert.ok(i>=0,file);assert.equal(map.sourcesContent[i],readFileSync(join(root,file),'utf8'))
    }
    assert.equal(map.sources.some(s=>s.includes('/@tarojs/')),false)
    console.log('FIELD_PRESS_NATIVE',JSON.stringify({platform,bytes:readFileSync(join(out,name)).length,device:false}))
  }
} finally {rmSync(work,{recursive:true,force:true})}
