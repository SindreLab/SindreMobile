import { stageMediaPipe, stageMediaPipeLanguage, configureMediaPipeAndroidSdk } from './mediapipe.mjs'
import { stageSpeech } from './stage-speech.mjs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { arch } from 'node:os'
import { androidSdk, findProgram, inspectToolchains, NATIVE_ANDROID } from './doctor.mjs'
import getSampleEndpoint from '../config/sample-endpoint.cjs'

export const EXPO_HOST_FILES = ['package.json', 'bun.lock', 'app.json', 'index.js', 'babel.config.js', 'metro.config.js', 'with-call-projection.cjs']

const generated = new Set(['node_modules', 'dist', '.expo', '.taro', '.swc', '.git', '.cache', 'test-results'])
/** 生成 starter 时仅保存源码，不携带本机依赖、产物或环境配置。 */
export function isStarterSource(path) {
  const name = basename(path).toLowerCase()
  return !generated.has(name) && name !== '.env' && !name.startsWith('.env.')
}

const terminal = (title, bin, args, { cwd, env, capture = false } = {}) => {
  const r = spawnSync(bin, args, { cwd, env, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit', windowsHide: true })
  if (r.error || r.status !== 0) {
    const detail = capture ? (r.stderr || '').trim().split('\n').at(-1) : ''
    throw Error(title + '失败：' + (r.error?.code ?? r.signal ?? ('退出码 ' + r.status)) + (detail ? '；' + detail : ''))
  }
  return r.stdout ?? ''
}
const dirEntries = (path, suffix) => readdirSync(path, { withFileTypes: true })
  .filter(item => item.name.endsWith(suffix)).map(item => item.name)
const exactlyOne = (items, title) => {
  if (items.length !== 1) throw Error('应生成一个' + title + '，实际 ' + items.length)
  return items[0]
}
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const requireFile = path => {
  if (!existsSync(path) || !statSync(path).isFile() || statSync(path).size === 0) throw Error('缺少原生产物：' + basename(path))
  return path
}

export function androidArchitectures(value = 'arm64-v8a') {
  const abis = value.split(',').map(s => s.trim())
  if (!abis.length || new Set(abis).size !== abis.length || !abis.every(abi => ['arm64-v8a', 'x86_64'].includes(abi)))
    throw Error('SINDRE_ANDROID_ABIS 只能指定 arm64-v8a、x86_64，或逗号分隔的两者。')
  return abis
}

export function nativeEnvironment() {
  return { ...process.env, CI: '1', NODE_ENV: 'production', EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1', EXPO_NO_DOTENV: '1',
    NODE_BINARY: process.execPath, COCOAPODS_DISABLE_STATS: 'true', RCT_USE_RN_DEP: '1',
    RCT_USE_PREBUILT_RNCORE: '1', RCT_SYMBOLICATE_PREBUILT_FRAMEWORKS: '0' }
}

/** 颜色由微信/H5 使用的同一份样式生成，原生没有另一套独立配色。 */
export function getNativePalette(css) {
  const keys = ['paper', 'ink', 'muted', 'line', 'control-line', 'field', 'accent', 'on-accent', 'focus',
    'accent-press', 'tint', 'tint-press', 'alert', 'alert-bg']
  const blocks = [...css.matchAll(/page,\s*:root\s*\{([^}]+)\}/g)]
  if (blocks.length !== 2) throw Error('需要默认浅色和深色两个主题')
  return Object.fromEntries(['light', 'dark'].map((mode, i) => {
    const values = new Map([...blocks[i][1].matchAll(/--sm-([\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]))
    return [mode, Object.fromEntries(keys.map(key => {
      if (!values.has(key)) throw Error('共有主题缺少 ' + key)
      return [key, values.get(key)]
    }))]
  }))
}

/**
 * 只把已公开的本地源码入口交给 Metro。新增 SDK 子模块不用再改构建模板；
 * 条件入口优先选择 react-native，普通无后缀入口继续由 Metro 选择 .native 文件。
 */
export function getNativeExports(entries) {
  const paths = []
  for (const [key, entry] of Object.entries(entries ?? {})) {
    if (!(key === '.' || /^\.\/[\w-]+(?:\/[\w-]+)*$/.test(key))) continue
    let target = entry
    while (target && typeof target === 'object' && !Array.isArray(target))
      target = target['react-native'] ?? target.import ?? target.default
    if (typeof target !== 'string' || !target.startsWith('./src/')) continue
    const parts = target.slice(2).split('/')
    if (!parts.every(part => /^[\w.-]+$/.test(part) && part !== '.' && part !== '..') ||
        !/\.(?:[mc]?[jt]sx?)$/.test(target)) throw Error('无效的 SDK 源码导出：' + key)
    const name = key === '.' ? 'sindremobile' : 'sindremobile/' + key.slice(2)
    paths.push([name, target.slice(2).replace(/\.(?:[mc]?[jt]sx?)$/, '')])
  }
  if (!paths.some(([name]) => name === 'sindremobile')) throw Error('缺少 SindreMobile 主源码入口')
  return Object.fromEntries(paths)
}

/** 可选 Expo 工具链只在正式原生构建或原生验收时安装，不进入 Taro 依赖。 */
export function prepareNativeProject(root, host, env, { install = true } = {}) {
  const template = join(root, 'templates', 'expo')
  const source = join(root, 'src')
  const colors = getNativePalette(readFileSync(join(source, 'theme', 'tokens.css'), 'utf8'))
  const exportsMap = getNativeExports(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).exports)
  const url = getSampleEndpoint(env.SINDRE_FEED_URL)
  if (install) {
    const bun = findProgram('bun', env)
    if (!bun) throw Error('原生宿主需要 Bun，请安装后重试。')
    terminal('锁定安装 Expo 宿主依赖', bun, ['install', '--frozen-lockfile'], { cwd: template, env })
  }
  const modules = realpathSync(join(template, 'node_modules'))
  mkdirSync(host)
  if (env.SINDRE_SCREEN_RECORD === '1') {
    cpSync(join(root,'templates','screen-recording'),join(host,'modules','sindre-screen-recording'),
      {recursive:true,force:false,errorOnExist:true,filter:isStarterSource})
  }
  if (env.SINDRE_NATIVE_PERIPHERALS === '1') {
    cpSync(join(root, 'native', 'peripherals'), join(host, 'modules', 'sindremobile-peripherals'),
      { recursive: true, force: false, errorOnExist: true, filter: isStarterSource })
  }
  const speechSelected=stageSpeech(root,host,env)
  const languageSelected=stageMediaPipeLanguage(root, host, env.SINDRE_MEDIAPIPE_LANGUAGE_MODELS)
  stageMediaPipe(root, host, env.SINDRE_MEDIAPIPE_MODEL, env.SINDRE_MEDIAPIPE_MODELS,languageSelected)
  for (const file of EXPO_HOST_FILES) cpSync(join(template, file), join(host, file))
  if(speechSelected) {
    const file=join(host,'app.json'),app=JSON.parse(readFileSync(file,'utf8'))
    app.expo.ios??={};app.expo.ios.infoPlist??={}
    app.expo.ios.infoPlist.NSSpeechRecognitionUsageDescription??=env.SINDRE_SPEECH_USAGE_DESCRIPTION||'仅在您选择后，在本设备上将提供的语音转换为文字。'
    writeFileSync(file,JSON.stringify(app))
  }
  const localModules=join(template,'modules')
  if(existsSync(localModules))cpSync(localModules,join(host,'modules'),{recursive:true,filter:isStarterSource})
  cpSync(source, join(host, 'src'), { recursive: true, filter: isStarterSource })
  mkdirSync(join(host, 'examples'))
  cpSync(join(root, 'examples', 'field-notes'), join(host, 'examples', 'field-notes'), { recursive: true, filter: isStarterSource })
  symlinkSync(modules, join(host, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  writeFileSync(join(host, 'src', 'theme', 'native-tokens.json'), JSON.stringify(colors))
  writeFileSync(join(host, 'sample-feed.json'), JSON.stringify(url))
  writeFileSync(join(host, 'sindre-exports.json'), JSON.stringify(exportsMap))
  return join(modules, 'expo')
}

export function exportNativeBundle(host, expo, platform, out, env) {
  terminal('Expo ' + platform + ' Hermes 打包', process.execPath,
    [join(expo, 'bin', 'cli'), 'export', '--platform', platform, '--source-maps', '--max-workers', '2', '--output-dir', out],
    { cwd: host, env })
}

function requireToolchain(platform, env) {
  const info = inspectToolchains({ env })
  if (platform === 'android') {
    const { platforms, buildTools, pinnedNdk, pinnedCmake, jdk } = info.android
    const missing = [
      [platforms.some(p => p === 'android-37' || p === 'android-37.0'), 'Android API 37'],
      [buildTools.includes(NATIVE_ANDROID.tools), 'Build Tools ' + NATIVE_ANDROID.tools],
      [pinnedNdk, 'NDK ' + NATIVE_ANDROID.ndk],
      [pinnedCmake, 'CMake ' + NATIVE_ANDROID.cmake],
      [jdk, 'JDK 17+'],
    ].filter(([ready]) => !ready).map(([, label]) => label)
    if (missing.length) throw Error('未找到 ' + missing.join('、') + '。请先 bun run doctor；不会代装 SDK。')
    const java = findProgram('java', env, env.JAVA_HOME && join(env.JAVA_HOME, 'bin'))
    const javac = findProgram('javac', env, env.JAVA_HOME && join(env.JAVA_HOME, 'bin'))
    const version = terminal('JDK 验证', javac, ['-version'], { env, capture: true }).match(/javac (\d+)/)
    if (!version || Number(version[1]) < 17) throw Error('Android 需要 JDK 17 或更高版本。')
    return { java, sdk: androidSdk(env), abis: androidArchitectures(env.SINDRE_ANDROID_ABIS) }
  }
  if (!info.ios.hostOS) throw Error('iOS 模拟器出包需要 macOS 和 Xcode 26.4+，当前主机不能生成 .app。')
  if (!info.ios.xcodebuild || !info.ios.xcrun || !info.ios.cocoapods)
    throw Error('iOS 缺少 Xcode、xcrun 或 CocoaPods。请先 bun run doctor；不会代装。')
  const version = terminal('Xcode 检查', 'xcodebuild', ['-version'], { env, capture: true }).match(/^Xcode (\d+)\.(\d+)/m)
  if (!version || Number(version[1]) < 26 || (Number(version[1]) === 26 && Number(version[2]) < 4))
    throw Error('Expo 58 需要 Xcode 26.4 或更高版本。')
  terminal('iOS 模拟器 SDK 检查', 'xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { env, capture: true })
  return { abi: arch() === 'arm64' ? 'arm64' : 'x86_64' }
}

function buildAndroid(host, out, env, { java, sdk, abis }, appId) {
  const project = join(host, 'android')
  const tools = join(sdk, 'build-tools', NATIVE_ANDROID.tools)
  const aapt = join(tools, process.platform === 'win32' ? 'aapt.exe' : 'aapt')
  const signer = join(tools, 'lib', 'apksigner.jar')
  // 官方 Expo 本地模板的 release variant 自带调试签名，但嵌入 JS，不依赖 Metro。
  const gradle = readFileSync(join(project, 'app', 'build.gradle'), 'utf8')
  if (!/release\s*\{\s*(?:\/\/[^\n]*\n\s*)*signingConfig\s+signingConfigs\.debug\b/.test(gradle))
    throw Error('生成的 Android 模板不是当前验收的调试签名配置，不进行商店签名。')
  if (env.SINDRE_MEDIAPIPE_MODEL || env.SINDRE_MEDIAPIPE_MODELS || env.SINDRE_MEDIAPIPE_LANGUAGE_MODELS || env.SINDRE_SPEECH_MODELS || env.SINDRE_NATIVE_SPEECH==='1') configureMediaPipeAndroidSdk(project)
  appendFileSync(join(project, 'gradle.properties'), '\nandroid.builder.sdkDownload=false\n')
  terminal('Android Gradle 出包', java,
    ['-classpath', join('gradle', 'wrapper', 'gradle-wrapper.jar'), 'org.gradle.wrapper.GradleWrapperMain',
      '--no-daemon', '--no-build-cache', '--console=plain', ':app:assembleRelease',
      '-PreactNativeArchitectures=' + abis.join(','), '-Pandroid.builder.sdkDownload=false'],
    { cwd: project, env: { ...env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk } })
  const apk = requireFile(join(project, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'))
  const badging = terminal('Android APK 标识检查', aapt, ['dump', 'badging', apk], { env, capture: true })
  const files = terminal('Android APK 内容检查', aapt, ['list', apk], { env, capture: true }).trim().split(/\r?\n/)
  const actual = [...new Set(files.filter(f => /^lib\/[^/]+\/.+\.so$/.test(f)).map(f => f.split('/')[1]))].sort()
  if (!badging.includes("package: name='" + appId + "'") || !files.includes('classes.dex') ||
      !files.includes('assets/index.android.bundle') || actual.join(',') !== [...abis].sort().join(','))
    throw Error('APK 缺少匹配的包名、DEX、内置 JS 或所选 ABI；未交付。')
  const cert = terminal('Android APK 签名检查', java, ['-jar', signer, 'verify', '--print-certs', apk], { env, capture: true })
  if (!cert.includes('CN=Android Debug')) throw Error('APK 不是标准 Android 调试签名；未交付。')
  const artifact = 'app-preview.apk'
  cpSync(apk, join(out, artifact))
  return { kind: 'debug-key-apk', artifact, appId, abis: actual, bytes: statSync(apk).size, sha256: digest(apk), embeddedJs: true }
}

function buildIOS(host, out, env, { abi }, appId) {
  const project = join(host, 'ios')
  terminal('iOS CocoaPods 安装', 'pod', ['install'], { cwd: project, env })
  const workspace = exactlyOne(dirEntries(project, '.xcworkspace'), ' iOS workspace')
  const xcodeproj = exactlyOne(dirEntries(project, '.xcodeproj'), ' iOS 工程')
  const scheme = basename(exactlyOne(dirEntries(join(project, xcodeproj, 'xcshareddata', 'xcschemes'), '.xcscheme'),
    ' iOS scheme'), '.xcscheme')
  const derived = join(host, 'derived')
  // Release 配置把 JavaScript 放入 .app；签名关闭且明确目标只有 Simulator。
  terminal('iOS Xcode 模拟器出包', 'xcodebuild',
    ['-workspace', workspace, '-scheme', scheme, '-configuration', 'Release', '-sdk', 'iphonesimulator',
      '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', derived, '-jobs', '2', '-quiet',
      'CODE_SIGNING_ALLOWED=NO', 'CODE_SIGNING_REQUIRED=NO', 'CODE_SIGN_IDENTITY=', 'build'], { cwd: project, env })
  const products = join(derived, 'Build', 'Products', 'Release-iphonesimulator')
  const artifact = exactlyOne(dirEntries(products, '.app'), '模拟器 .app')
  const app = join(products, artifact)
  const plist = requireFile(join(app, 'Info.plist'))
  const key = name => terminal('iOS Info.plist 检查', '/usr/libexec/PlistBuddy',
    ['-c', 'Print :' + name, plist], { env, capture: true }).trim()
  if (key('CFBundleIdentifier') !== appId || key('DTPlatformName') !== 'iphonesimulator' ||
      existsSync(join(app, 'embedded.mobileprovision'))) throw Error('应用标识或目标不匹配，或意外包含设备描述文件；未交付。')
  const executable = requireFile(join(app, key('CFBundleExecutable')))
  const bundle = requireFile(join(app, 'main.jsbundle'))
  terminal('iOS 架构检查', 'xcrun', ['lipo', executable, '-verify_arch', abi], { env, capture: true })
  const buildInfo = terminal('iOS Mach-O 平台检查', 'xcrun', ['vtool', '-show-build', executable], { env, capture: true })
  if (!/^\s*platform\s+(?:IOSSIMULATOR|7)\s*$/mi.test(buildInfo)) throw Error('不是 iOS Simulator Mach-O；未交付。')
  terminal('复制模拟器 .app', '/usr/bin/ditto', [app, join(out, artifact)], { env })
  return { kind: 'unsigned-simulator-app', artifact, appId, abis: [abi], bundleBytes: statSync(bundle).size,
    bundleSha256: digest(bundle), embeddedJs: true }
}

export function prebuildNative(host, expo, platform, env) {
  terminal('Expo 原生工程生成', process.execPath,
    [join(expo, 'bin', 'cli'), 'prebuild', '--platform', platform, '--no-install', '--template', join(expo, 'template.tgz')],
    { cwd: host, env })
}

export function buildNative(root, stage, platform) {
  const env = nativeEnvironment()
  const tools = requireToolchain(platform, env)
  const work = mkdtempSync(join(stage, '.native-work-'))
  try {
    const host = join(work, 'project')
    const expo = prepareNativeProject(root, host, env)
    const config = JSON.parse(readFileSync(join(host, 'app.json'), 'utf8')).expo
    const id = platform === 'android' ? config.android.package : config.ios.bundleIdentifier
    prebuildNative(host, expo, platform, env)
    return platform === 'android' ? buildAndroid(host, stage, env, tools, id) : buildIOS(host, stage, env, tools, id)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
