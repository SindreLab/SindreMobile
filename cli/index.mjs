#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { inspectToolchains } from './doctor.mjs'
import { buildNative, EXPO_HOST_FILES, isStarterSource } from './native.mjs'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const [action, arg, ...rest] = process.argv.slice(2)
const allowed = ['weapp', 'h5', 'android', 'ios']
const starterTests = ['browser-http','cli','core','doctor','native-cli'].map(name => 'tests/' + name + '.test.mjs')
const message = e => e instanceof Error ? e.message : String(e)
const hostNote = {
  android: 'P0 Android：build 生成可脱离 Metro 的调试签名 APK；本 CLI 不安装或启动设备。',
  ios: 'P0 iOS：build 生成内置 JS 的无签名模拟器 .app；不是手机安装包。',
}
function taroPath() {
  const config = require.resolve('@tarojs/cli/package.json')
  const bin = JSON.parse(readFileSync(config, 'utf8')).bin
  return resolve(dirname(config), typeof bin === 'string' ? bin : bin.taro)
}
function runTaro(platform, watch, out) {
  let cli
  try { cli = taroPath() } catch { throw Error('未找到本地 Taro CLI；请先 bun install --frozen-lockfile。') }
  const args = [cli, 'build', '--type', platform]
  if (watch) args.push('--watch')
  const p = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit',
    env: { ...process.env, NODE_ENV: watch ? 'development' : 'production', SINDRE_BUILD_OUT: out } })
  if (p.error || p.status !== 0) throw Error(message(p.error || p.signal || ('Taro 退出码 ' + p.status)))
}
function validate(platform, path) {
  if (platform === 'weapp') {
    const config = JSON.parse(readFileSync(join(path, 'app.json'), 'utf8'))
    if (!config.pages?.length) throw Error('小程序没有可运行的页面')
    for (const file of ['app.js', ...config.pages.flatMap(page => [page + '.js', page + '.wxml'])]) {
      if (!statSync(join(path, file)).size) throw Error('缺少完整产物：' + file)
    }
  } else if (!statSync(join(path, 'index.html')).size || !readdirSync(path, { recursive: true }).some(f => String(f).endsWith('.js'))) {
    throw Error('缺少 H5 入口或 JavaScript 产物')
  }
}
function build(platform) {
  const outRoot = join(root, 'dist')
  mkdirSync(outRoot, { recursive: true })
  const dest = join(outRoot, platform)
  if (existsSync(dest) && !existsSync(join(dest, '.sindremobile-output'))) throw Error('拒绝覆盖未标记的目录：' + dest)
  const stage = mkdtempSync(join(outRoot, '.stage-' + platform + '-'))
  let backup
  try {
    let native = {}
    if (hostNote[platform]) native = buildNative(root, stage, platform)
    else {
      runTaro(platform, false, relative(root, stage))
      validate(platform, stage)
    }
    writeFileSync(join(stage, '.sindremobile-output'), platform + '\n')
    if (existsSync(dest)) { backup = stage + '.old'; renameSync(dest, backup) }
    try { renameSync(stage, dest) } catch (e) { if (backup) renameSync(backup, dest); throw e }
    if (backup) rmSync(backup, { recursive: true, force: true })
    return { output: relative(root, dest), ...native }
  } finally { if (existsSync(stage)) rmSync(stage, { recursive: true, force: true }) }
}
function createProject(where) {
  if (!where) throw Error('用法：node cli/index.mjs create MyApp')
  const dest = resolve(where)
  if (existsSync(dest)) throw Error('目录已存在，不会覆盖：' + dest)
  mkdirSync(dest)
  try {
    for (const file of ['package.json','bun.lock','tsconfig.json','babel.config.js','config','src','cli','examples/field-notes',...starterTests,'.gitignore','project.config.json','docs/P0.md','docs/NATIVE_CLI.md','docs/AI_NATIVE.md','templates/mediapipe','templates/mediapipe-language','templates/speech','templates/expo/modules',...EXPO_HOST_FILES.map(name => 'templates/expo/' + name)]) {
      mkdirSync(dirname(join(dest,file)), { recursive: true })
      cpSync(join(root, file), join(dest, file), { recursive: true, filter: isStarterSource })
    }
  } catch (e) { rmSync(dest, { recursive: true, force: true }); throw e }
  console.log('已创建 ' + basename(dest) + '。进入目录后 bun install --frozen-lockfile，再 bun run dev。')
}
try {
  const named=action==='create' && rest.length===2 && rest[0]==='--template'
  if ((!named && rest.length) || !['create','doctor','dev','build'].includes(action)) throw Error('用法：create <新目录> [--template 名称] | doctor | dev [h5|weapp] | build <weapp|h5|android|ios|all>')
  if(named){
    const entry=join(root,'templates/shop/create.mjs')
    if(!arg || !existsSync(entry))throw Error('请在含有可编辑模板目录的 SindreMobile 仓库运行 create <新目录> --template <名称>。')
    const result=spawnSync(process.execPath,[entry,arg,rest[1]],{stdio:'inherit'})
    if(result.error || result.status!==0)throw Error('没有生成模板。请检查模板名称及目标路径。')
  }else if (action === 'create') createProject(arg)
  else if (action === 'doctor') {
    if (arg && arg !== '--json') throw Error('用法：doctor [--json]')
    let taro
    try { taro = require('@tarojs/cli/package.json').version } catch {}
    const info = inspectToolchains({ taro, nativeHost: existsSync(join(root,'templates','expo','node_modules','expo','package.json')) })
    if (arg === '--json') { console.log(JSON.stringify(info, null, 2)); process.exit(0) }
    const yn = v => v ? '已发现' : '未发现'
    console.log('Node ' + info.node + '；Bun 命令 ' + yn(info.bun) + '；Taro ' + (info.taro || '未安装'))
    console.log('Android：SDK 平台 ' + info.android.platforms.length + ' 个，build-tools ' + info.android.buildTools.length + ' 套，JDK ' + yn(info.android.jdk) + '，固定 NDK ' + yn(info.android.pinnedNdk) + '，CMake ' + yn(info.android.pinnedCmake) + '，adb ' + yn(info.android.adb))
    console.log('iOS：' + (info.ios.hostOS ? 'macOS，xcodebuild ' + yn(info.ios.xcodebuild) + '，CocoaPods ' + yn(info.ios.cocoapods) : '此主机非 macOS'))
    console.log('微信开发者工具 CLI：' + yn(info.weapp.devtools) + '；可用 WECHAT_DEVTOOLS_CLI 指定实际位置。')
    console.log('这是工具探测，不代表原生宿主、签名、微信权限或真机通过。')
    for (const [p,n] of Object.entries(hostNote)) console.log(p + ': ' + n)
  } else if (action === 'dev') {
    const platform = arg || 'h5'
    if (!['weapp','h5'].includes(platform)) throw Error(hostNote[platform] ? 'dev 目前提供 H5/微信调试；原生请使用 build 后在设备工具中打开产物。' : '未知调试目标')
    runTaro(platform, true, 'dist/dev-' + platform)
  } else {
    const targets = arg === 'all' ? allowed : [arg]
    if (!targets.every(p => allowed.includes(p))) throw Error('指定目标 weapp、h5、android、ios 或 all')
    const results = {}
    for (const p of targets) {
      try { results[p] = { status: 'built', ...build(p), deviceVerified: false } }
      catch (e) { results[p] = { status: 'not_built', reason: message(e), deviceVerified: false }; process.exitCode = 1 }
    }
    mkdirSync(join(root,'dist'), { recursive: true })
    writeFileSync(join(root,'dist','compatibility.json'), JSON.stringify(results,null,2) + '\n')
    console.log(JSON.stringify(results,null,2))
  }
} catch (error) { console.error(message(error)); process.exitCode = 1 }
