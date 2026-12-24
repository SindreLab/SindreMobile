import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { androidArchitectures, EXPO_HOST_FILES, getNativeExports, getNativePalette, nativeEnvironment, prepareNativeProject } from '../cli/native.mjs'
import { inspectToolchains, NATIVE_ANDROID } from '../cli/doctor.mjs'
import { network as nativeNetwork } from '../src/network/index.native.ts'
import getSampleEndpoint from '../config/sample-endpoint.cjs'

test('兼容 37/37.0 SDK 目录，NDK 与 CMake 单独检查，不透露本地路径', () => {
  const temp = mkdtempSync(join(tmpdir(),'sm-native-tools-'))
  try {
    const all = ['platforms/android-37.0/android.jar','build-tools/37.0.0/aapt2',
      'ndk/'+NATIVE_ANDROID.ndk+'/source.properties','cmake/'+NATIVE_ANDROID.cmake+'/bin/cmake','jdk/bin/java','jdk/bin/javac']
    for (const f of all) { const p = join(temp,f); mkdirSync(dirname(p), { recursive:true }); writeFileSync(p,'fixture') }
    const os = 'linux'
    const info = inspectToolchains({ env:{ ANDROID_HOME:temp, JAVA_HOME:join(temp,'jdk') }, os })
    assert.deepEqual(info.android.platforms,['android-37.0'])
    assert.equal(info.android.pinnedNdk,true)
    assert.equal(info.android.pinnedCmake,true)
    assert.equal(info.android.jdk,true)
    assert.equal(info.android.nativeHost,false)
    assert.equal(info.deviceVerified,false)
    assert.doesNotMatch(JSON.stringify(info), /sm-native-tools/)
  } finally { rmSync(temp,{recursive:true,force:true}) }
})

test('只接受明确定义的模拟器/设备 Android ABI，不把任意输入交给 Gradle', () => {
  assert.deepEqual(androidArchitectures(),['arm64-v8a'])
  assert.deepEqual(androidArchitectures('x86_64, arm64-v8a'),['x86_64','arm64-v8a'])
  for (const bad of ['','armeabi','arm64-v8a,arm64-v8a','arm64-v8a;echo x'])
    assert.throws(()=>androidArchitectures(bad), /SINDRE_ANDROID_ABIS/)
})

test('三端复用同一 HTTPS 配置和主题；未知颜色或携凭据的地址拒绝打包', () => {
  assert.equal(getSampleEndpoint('https://example.com/entries'),'https://example.com/entries')
  assert.throws(()=>getSampleEndpoint('http://example.com/entries'),/HTTPS/)
  assert.throws(()=>getSampleEndpoint('https://user:pass@example.com/entries'),/账号密码/)
  const css = readFileSync(new URL('../src/theme/tokens.css',import.meta.url),'utf8')
  const colors = getNativePalette(css)
  assert.notEqual(colors.light.paper,colors.dark.paper)
  assert.equal(colors.light['on-accent'],'#ffffff')
  assert.throws(()=>getNativePalette(css.replaceAll('--sm-paper','--other')),/缺少 paper/)
})

test('Metro 构建入口跟随公开导出，并优先原生条件', () => {
  const entries = {'.':'./src/index.ts',
    './storage/file':'./src/storage/file/index.ts',
    './app/lifecycle': { 'react-native':'./src/app/lifecycle/index.native.ts', default:'./src/app/lifecycle/index.ts' },
    './graphics': { 'react-native':'./src/graphics/index.native.tsx', default:'./src/graphics/index.ts' },
    './package.json':'./package.json', './mock/*':'./src/mock/*.ts'}
  assert.deepEqual(getNativeExports(entries), {
    sindremobile:'src/index', 'sindremobile/storage/file':'src/storage/file/index',
    'sindremobile/app/lifecycle':'src/app/lifecycle/index.native', 'sindremobile/graphics':'src/graphics/index.native',
  })
  assert.throws(()=>getNativeExports({ ...entries, './bad':'./src/../foo.ts' }),/无效的 SDK 源码导出/)
  assert.throws(()=>getNativeExports({ './standalone':'./src/only.ts' }),/主源码入口/)
})

test('生成独立 RN 构建目录共享真实业务源码，不复制账号配置或 JS 依赖', () => {
  const temp = mkdtempSync(join(tmpdir(),'sm-test-native-'))
  try {
    const source = join(temp,'source'), dest = join(temp,'host')
    const repo = fileURLToPath(new URL('..',import.meta.url))
    const sdk = join(source,'templates','expo')
    const page = 'examples/field-notes/pages/index/index.tsx'
    const files = [...EXPO_HOST_FILES.map(f=>'templates/expo/'+f), 'src/theme/tokens.css', 'package.json', page]
    for (const f of files) { const p=join(source,f); mkdirSync(dirname(p),{recursive:true});copyFileSync(join(repo,f),p) }
    mkdirSync(join(sdk,'modules','example'),{recursive:true})
    writeFileSync(join(sdk,'modules','example','expo-module.config.json'),'{}')
    mkdirSync(join(sdk,'node_modules','expo'),{recursive:true})
    writeFileSync(join(sdk,'.env'),'EXAMPLE_PRIVATE=sentinel-not-for-artifacts')
    mkdirSync(join(source,'examples','field-notes','node_modules'))
    writeFileSync(join(source,'examples','field-notes','.env.local'),'EXAMPLE_PRIVATE=sentinel-not-for-artifacts')
    const env = { ...nativeEnvironment(), SINDRE_FEED_URL:'https://example.com/entries' }
    assert.equal(prepareNativeProject(source,dest,env,{install:false}),join(sdk,'node_modules','expo'))
    assert.deepEqual(readFileSync(join(dest,page)),readFileSync(join(repo,page)))
    assert.equal(JSON.parse(readFileSync(join(dest,'sample-feed.json'),'utf8')),'https://example.com/entries')
    assert.equal(readFileSync(join(dest,'modules','example','expo-module.config.json'),'utf8'),'{}')
    assert.equal(JSON.parse(readFileSync(join(dest,'sindre-exports.json'),'utf8')).sindremobile,'src/index')
    assert.throws(()=>readFileSync(join(dest,'.env')), {code:'ENOENT'})
    assert.throws(()=>readFileSync(join(dest,'examples','field-notes','.env.local')), {code:'ENOENT'})
    assert.throws(()=>readFileSync(join(dest,'examples','field-notes','node_modules')), {code:'ENOENT'})
  } finally { rmSync(temp,{recursive:true,force:true}) }
})

test('原生网络状态可调用并明确不支持，不探测服务或阻止业务请求', async () => {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = () => { calls++; throw Error('不得发探针请求') }
  try {
    const status = await nativeNetwork.getStatus()
    assert.deepEqual(status, {ok:false,reason:'unsupported',message:'当前宿主未安装可选的 Expo Network，可继续尝试原操作。'})
    assert.equal(calls,0)
  } finally { globalThis.fetch = original }
})
