import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
const dir = dirname(fileURLToPath(import.meta.url))
const results = []
for (const platform of ['android','ios']) {
  const prefix = join(dir,'dist',platform)
  const meta = JSON.parse(readFileSync(join(prefix,'metadata.json'),'utf8'))
  const bundle = meta.fileMetadata[platform]?.bundle
  assert.equal(meta.bundler,'metro'); assert.ok(bundle?.endsWith('.hbc'), '缺少实际 Hermes .hbc')
  const bytes = readFileSync(join(prefix, bundle))
  const sm = JSON.parse(readFileSync(join(prefix, bundle + '.map'),'utf8'))
  const paths = sm.sources.map(source => source.split(String.fromCharCode(92)).join('/'))
  const page = 'examples/field-notes/pages/index/index.tsx'
  const index = paths.findIndex(x => x.endsWith(page))
  assert.ok(index >= 0,'必须引用真实共享业务页')
  const source = readFileSync(join(dir,'../..',page),'utf8')
  assert.equal(sm.sourcesContent?.[index], source, '产物中的业务源码必须与已提交的页面逐字节相同')
  for (const local of ['adapters/ui.tsx','adapters/network.ts','adapters/camera.ts']) {
    const at = paths.findIndex(x => x === local || x.endsWith('/'+local))
    assert.ok(at >= 0,'未加载原生适配 '+local)
    assert.equal(sm.sourcesContent[at],readFileSync(join(dir,local),'utf8'),'适配器来源与该目录不匹配')
  }
  assert.ok(!paths.some(x=>('/' + x).includes('/node_modules/@tarojs/')),'原生包不能捎带整个 Taro')
  results.push({platform,sourceLines:source.trimEnd().split('\n').length,bytes:bytes.length,sourceMapBytes:statSync(join(prefix,bundle+'.map')).size,
    sha256:createHash('sha256').update(bytes).digest('hex'),physicalDeviceVerified:false})
}
console.log(JSON.stringify(results,null,2))
