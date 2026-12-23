import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { exportNativeBundle, nativeEnvironment, prepareNativeProject, prebuildNative } from '../cli/native.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const work = mkdtempSync(join(tmpdir(),'sm-native-qa-'))
const host = join(work, 'project')
const env = nativeEnvironment()
try {
  const expo = prepareNativeProject(root, host, env, { install: false })
  const page = 'examples/field-notes/pages/index/index.tsx'
  const source = readFileSync(join(root, page), 'utf8')
  const shared = [page, 'src/network/useRemote.ts', 'src/network/index.native.ts',
    'src/ui/index.native.tsx', 'src/hardware/camera/index.native.ts']
  for (const platform of ['android','ios']) {
    const out = join(work,platform)
    exportNativeBundle(host, expo, platform, out, env)
    const meta = JSON.parse(readFileSync(join(out,'metadata.json'),'utf8'))
    const name = meta.fileMetadata[platform]?.bundle
    assert.equal(meta.bundler,'metro')
    assert.match(name ?? '', /\.hbc$/)
    const bytes = readFileSync(join(out,name))
    const map = JSON.parse(readFileSync(join(out,name+'.map'),'utf8'))
    const paths = map.sources.map(s => s.replace(/\\/g,'/'))
    for (const path of shared) {
      const at = paths.findIndex(s => s === path || s.endsWith('/'+path))
      assert.notEqual(at, -1, '缺少真实模块：'+path)
      assert.equal(map.sourcesContent[at],readFileSync(join(root,path),'utf8'),'打包源码与仓库不一致：'+path)
    }
    assert.equal(paths.filter(s=>/(^|\/)node_modules\/react\/index\.js$/.test(s)).length,1,'只能加载隔离宿主的一份 React')
    assert.ok(!paths.some(s=>/(^|\/)node_modules\/@tarojs\//.test(s)),'原生包不能混入 Taro')
    assert.ok(bytes.length > 10000)
    console.log(JSON.stringify({ platform, businessLines: source.trimEnd().split('\n').length, bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'), nativeBinary: false, deviceVerified: false }))
  }
  prebuildNative(host, expo, 'android', env)
  prebuildNative(host, expo, 'ios', env)
  assert.match(readFileSync(join(host,'android','app','build.gradle'),'utf8'), /dev\.sindremobile\.fieldnotes/)
  assert.match(readFileSync(join(host,'ios','Podfile'),'utf8'), /use_expo_modules!/)
  console.log('Android Gradle 与 iOS Xcode 工程真实生成；不是安装包或真机。')
} finally {
  rmSync(work,{recursive:true,force:true})
}
