import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const [cliCheckout, mode, destination = 'dist/native-graphics', example = 'outline'] = process.argv.slice(2)
const stl = example === 'stl'
assert.ok(stl || example === 'outline', '未知的图形样例')
assert.ok(cliCheckout && ['bundle', 'android', 'ios'].includes(mode),
  '用法：node qa/native-graphics.mjs <已检出的 Expo CLI 目录> bundle|android|ios [产物目录]')
const base = realpathSync(cliCheckout)
const { EXPO_HOST_FILES, nativeEnvironment, prepareNativeProject, exportNativeBundle, buildNative } =
  await import(pathToFileURL(join(base, 'cli', 'native.mjs')).href)
const svgVersion = '15.16.0'
const glVersion = '58.0.4', threeVersion = '0.185.1'
const lab = (...parts) => join(root, 'qa', 'fixtures', 'native-stl', ...parts)
const out = resolve(destination)
mkdirSync(out, { recursive: true })
const stagingRoot = realpathSync(out)
const work = mkdtempSync(join(stagingRoot, 'sindre-graphics-'))
const sdk = join(work, 'sdk')
const template = join(sdk, 'templates', 'expo')
const fromFixture = file => join(root, 'examples', 'graphics-preview', file)
const read = path => readFileSync(path, 'utf8')
const json = path => JSON.parse(read(path))
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n')
const env = nativeEnvironment()
function bun(args, cwd) {
  const child = spawnSync(process.platform === 'win32' ? 'bun.exe' : 'bun', args,
    { cwd, env, stdio: 'inherit', windowsHide: true })
  assert.equal(child.status, 0, child.error?.message || args.join(' ') + ' 失败')
}
function prepareConsumer() {
  mkdirSync(template, { recursive: true })
  for (const file of EXPO_HOST_FILES) cpSync(join(base, 'templates', 'expo', file), join(template, file))
  const localModules=join(base,'templates','expo','modules')
  if(existsSync(localModules))cpSync(localModules,join(template,'modules'),{recursive:true})
  for (const dir of ['src', 'config']) cpSync(join(base, dir), join(sdk, dir), { recursive: true })
  cpSync(join(root, 'src', 'graphics'), join(sdk, 'src', 'graphics'), { recursive: true })
  // CLI #4 的 最初 版本仍使用显式原生子路径；只在隔离测试工程补测试入口。
  const metroPath = join(template, 'metro.config.js')
  const config = read(metroPath)
  if (!config.includes('sindre-exports.json')) {
    const mark = "['sindremobile/ui', 'ui'],"
    assert.ok(config.includes(mark), '此 Expo 模板的入口与验收脚本不匹配')
    writeFileSync(metroPath, config.replace(mark, mark + "\n  ['sindremobile/graphics', 'graphics/index.native'],"))
  }
  const pkg = json(join(base, 'package.json'))
  pkg.exports['./graphics'] = json(join(root, 'package.json')).exports['./graphics']
  writeJson(join(sdk, 'package.json'), pkg)
  // 不改 CLI 或手记项目，只把 QA 消费页面放进 CLI 已支持的目录。
  const page = join(sdk, 'examples', 'field-notes', 'pages', 'index')
  mkdirSync(page, { recursive: true })
  for (const file of ['index.tsx','part.ts','reference.native.js','reference.ts','part-reference.png']) cpSync(fromFixture(file), join(page, file))
  const app = json(join(template, 'app.json'))
  app.expo.name = stl ? 'SindreMobile STL 试验' : 'SindreMobile 轮廓预览'
  app.expo.slug = stl ? 'sindremobile-stl-qa' : 'sindremobile-graphics-qa'
  app.expo.android.package = app.expo.ios.bundleIdentifier = stl ? 'dev.sindremobile.stlqa' : 'dev.sindremobile.graphicslab'
  if (stl && mode === 'android') {
    const plugin = 'keep-gl-android.cjs'
    cpSync(lab(plugin), join(page, plugin))
    app.expo.plugins = [...(app.expo.plugins ?? []), './examples/field-notes/pages/index/' + plugin]
  }
  writeJson(join(template, 'app.json'), app)
}

function setNativeEntry(svg) {
  // 无 SVG 套件模式从未导入它，避免把一个未注册的原生管理器带入普通宿主。
  if (stl && svg) {
    for (const name of ['preview.tsx', 'renderer.ts'])
      cpSync(lab(name), join(sdk, 'examples/field-notes/pages/index', name))
    cpSync(lab('entry.js'), join(template, 'index.js'))
    return
  }
  const file = svg ? 'native-entry.js' : 'native-entry-no-svg.js'
  // iOS 真机外的截图验收才使用文件指令及画面标记，不引入普通 SDK/Android 样例。
  const entry = mode === 'ios' ? join(root, 'qa', 'native-graphics-ios-entry.js') : fromFixture(file)
  writeFileSync(join(template, 'index.js'),
    read(entry).replace('./examples/graphics-preview/index', './examples/field-notes/pages/index/index'))
}
function installSvg(typecheck = false) {
  const pkg = json(join(template, 'package.json'))
  pkg.dependencies['react-native-svg'] = svgVersion
  if (typecheck) pkg.devDependencies = { ...pkg.devDependencies, '@types/react': '19.3.0', typescript: '5.8.3', 'expo-image-manipulator': '58.0.16',
    ...(!stl ? { 'expo-gl': glVersion } : {}) }
  if (stl) {
    Object.assign(pkg.dependencies, { 'expo-gl': glVersion, three: threeVersion })
    if (typecheck) pkg.devDependencies['@types/three'] = threeVersion
  }
  writeJson(join(template, 'package.json'), pkg)
  // 仅为隔离验收项目更新官方推荐的可选组件；不动仓库或默认宿主的 lock。
  bun(['install', '--ignore-scripts'], template)
  assert.equal(json(join(template, 'node_modules', 'expo', 'bundledNativeModules.json'))['react-native-svg'], svgVersion)
  assert.equal(json(join(template, 'node_modules', 'react-native-svg', 'package.json')).version, svgVersion)
  if (mode === 'ios' && !stl) {
    // 文件系统已随锁定的 Expo 宿主安装，验收入口不新增模块或默认宿主依赖。
    assert.equal(json(join(template, 'node_modules', 'expo-file-system', 'package.json')).version, '58.0.18')
  }
  if (stl) {
    assert.equal(json(join(template, 'node_modules', 'expo', 'bundledNativeModules.json'))['expo-gl'], '~' + glVersion)
    assert.equal(json(join(template, 'node_modules', 'expo-gl', 'package.json')).version, glVersion)
    assert.equal(json(join(template, 'node_modules', 'three', 'package.json')).version, threeVersion)
  }
}
/** 用实际 Expo 的 React 19 与库类型测试文档中的接入方式。 */
function verifyConsumerTypes(host) {
  writeFileSync(join(host, 'native-consumer.tsx'), `import Svg, { Path } from 'react-native-svg'
import { GLView } from 'expo-gl'
import * as ExpoImage from 'expo-image-manipulator'
import { createNativeImageEditor } from './src/graphics/image-editor-native'
export const imageDriver = createNativeImageEditor(ExpoImage, {info:async()=>({width:100,height:50})})
import { createNativeSTLViewer, ImageAnnotator, LineDrawing, NativeGraphicsProvider, ThreeViewer } from './src/graphics/index.native'
const NativeSTL = createNativeSTLViewer(GLView)
export const Preview = () => <NativeGraphicsProvider svg={Svg} path={Path} three={NativeSTL}>
  <LineDrawing paths={[{ points: [[0, 0], [3, 2], [2, 4]], closed: true }]} />
  <ThreeViewer src="/part.stl" />
  <ImageAnnotator src="file:///temporary/fixture.png" pixelSpacing={[.1,.12]} />
</NativeGraphicsProvider>
`)
  writeJson(join(host, 'tsconfig.consumer.json'), {
    compilerOptions: { types: ['react'], noEmit: true, strict: true, skipLibCheck: true,
      jsx: 'react-jsx', target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler',
      moduleSuffixes: ['.native', ''], resolveJsonModule: true, allowImportingTsExtensions: true },
    files: ['native-consumer.tsx'],
  })
  const typecheck = spawnSync(process.execPath, [join(host, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.consumer.json'],
  { cwd: host, env, stdio: 'inherit', windowsHide: true })
  assert.equal(typecheck.status, 0, typecheck.error?.message || 'Expo 公开接口类型验收未通过')
  console.log('Expo React 19、SVG、GLView 与 ImageManipulator 可选真实类型接入通过')
}
function verifyStlTypes(host) {
  writeJson(join(host, 'tsconfig.stl.json'), {
    compilerOptions: {
      types: ['react'], noEmit: true, strict: true, skipLibCheck: true, jsx: 'react-jsx',
      target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', moduleSuffixes: ['.native',''], resolveJsonModule: true, allowImportingTsExtensions: true,
      baseUrl: '.', paths: { sindremobile: ['./src/ui/index.native.tsx'],
        'sindremobile/graphics': ['./src/graphics/index.native.tsx'] },
    },
    files: ['examples/field-notes/pages/index/preview.tsx', 'examples/field-notes/pages/index/renderer.ts'],
  })
  const run = spawnSync(process.execPath, [join(host, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.stl.json'],
    { cwd: host, env, stdio: 'inherit', windowsHide: true })
  assert.equal(run.status, 0, run.error?.message || '原生 3D 协议类型验证失败')
}
function verifyNativeBundles(svg) {
  const gl = stl && svg
  const variant = gl ? 'with-native-stl' : svg ? 'with-svg' : 'without-svg'
  const host = join(work, variant)
  const expo = prepareNativeProject(sdk, host, env, { install: false })
  if (svg) verifyConsumerTypes(host)
  if (gl) verifyStlTypes(host)
  const nativeEntry = 'src/graphics/index.native.tsx'
  return ['android', 'ios'].map(platform => {
    const bundleOut = join(work, variant + '-' + platform)
    exportNativeBundle(host, expo, platform, bundleOut, env)
    const metadata = json(join(bundleOut, 'metadata.json'))
    const bundle = metadata.fileMetadata[platform]?.bundle ?? ''
    assert.equal(metadata.bundler, 'metro')
    assert.match(bundle, /\.hbc$/)
    const map = json(join(bundleOut, bundle + '.map'))
    const paths = map.sources.map(p => p.replaceAll('\\', '/'))
    const sources = [[join(root, nativeEntry), nativeEntry], gl ?
      [lab('renderer.ts'), 'examples/field-notes/pages/index/renderer.ts'] :
      [fromFixture('index.tsx'), 'examples/field-notes/pages/index/index.tsx']]
    for (const [source, path] of sources) {
      const at = paths.findIndex(p => p === path || p.endsWith('/' + path))
      assert.notEqual(at, -1, '缺少共享代码：' + path)
      assert.equal(map.sourcesContent[at], read(source))
    }
    assert.equal(paths.filter(p => /(^|\/)node_modules\/react\/index\.js$/.test(p)).length, 1)
    const selected = paths.some(p => /(^|\/)node_modules\/react-native-svg\//.test(p))
    assert.equal(selected, svg, 'SVG 仅在使用方显式启用时存在')
    assert.ok(!paths.some(p => /@tarojs\/|three-viewer\.h5|render-stl/.test(p)))
    assert.equal(paths.some(p => /(^|\/)node_modules\/three\//.test(p)), gl)
    assert.equal(paths.some(p => /(^|\/)node_modules\/expo-gl\//.test(p)), gl)
    return { platform, variant, bytes: readFileSync(join(bundleOut, bundle)).byteLength,
      svg: selected ? svgVersion : false, gl: gl ? glVersion : false, nativeBinary: false, deviceVerified: false }
  })
}

try {
  prepareConsumer()
  if (mode === 'bundle') {
    setNativeEntry(false)
    bun(['install', '--frozen-lockfile', '--ignore-scripts'], template)
    const minimal = verifyNativeBundles(false)
    setNativeEntry(true)
    installSvg(true)
    const records = [...minimal, ...verifyNativeBundles(true)]
    writeJson(join(out, 'hermes.json'), records)
    console.log(JSON.stringify(records))
  } else {
    setNativeEntry(true)
    installSvg()
    assert.deepEqual(readdirSync(out), [basename(work)], '验收目录必须是新目录，避免覆盖既有产物')
    const result = await buildNative(sdk, out, mode)
    writeJson(join(out, 'native.json'), { ...result, optionalSvg: svgVersion, ...(stl ? { experimentalExpoGL: glVersion, three: threeVersion, androidGlKeepRules: mode === 'android' } : {}), deviceVerified: false })
    console.log(JSON.stringify(result))
  }
} finally {
  const identity = relative(stagingRoot, realpathSync(work))
  if (identity.startsWith('sindre-graphics-') && !identity.includes(sep)) rmSync(work, { recursive: true })
}
