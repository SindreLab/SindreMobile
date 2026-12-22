import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export const NATIVE_ANDROID = { tools: '37.0.0', ndk: '27.1.12297006', cmake: '3.22.1' }
const file = path => {
  try { return !!path && statSync(path).isFile() } catch { return false }
}
function installed(folder, allowed, contains) {
  if (!folder || !existsSync(folder)) return []
  try { return readdirSync(folder).filter(n => allowed.test(n) && file(join(folder,n,contains))).sort() }
  catch { return [] }
}
export function findProgram(name, env, first, os = process.platform) {
  const path = env.PATH || env.Path || ''
  const extension = os === 'win32' ? '.exe' : ''
  return [first, ...path.split(delimiter)].filter(Boolean).map(folder => join(folder, name + extension)).find(file)
}
export function androidSdk(env, os = process.platform) {
  if (env.ANDROID_HOME || env.ANDROID_SDK_ROOT) return env.ANDROID_HOME || env.ANDROID_SDK_ROOT
  const home = env.HOME || env.USERPROFILE || homedir()
  const guess = os === 'darwin' ? join(home, 'Library', 'Android', 'sdk') :
    os === 'win32' ? (env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Android', 'Sdk')) : join(home, 'Android', 'Sdk')
  return guess && existsSync(guess) ? guess : undefined
}
/** 仅读 SDK 和平台工具的固定位置，不执行 adb、不尝试连设备，不输出私人目录和凭据。 */
export function inspectToolchains({ env = process.env, os = process.platform, taro = null, nativeHost = false } = {}) {
  const win = os === 'win32'
  const executable = (name, first) => !!findProgram(name, env, first, os)
  const sdk = androidSdk(env, os)
  const sdkFile = (...parts) => !!sdk && file(join(sdk, ...parts))
  const javaBin = env.JAVA_HOME && join(env.JAVA_HOME, 'bin')
  const wechat = [env.WECHAT_DEVTOOLS_CLI]
  if (win) for (const base of [env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean)) {
    for (const name of ['微信web开发者工具','微信开发者工具'])
      wechat.push(join(base,'Tencent',name,'cli.bat'))
  }
  if (os === 'darwin') wechat.push('/Applications/wechatwebdevtools.app/Contents/MacOS/cli')
  return {
    node: process.version, bun: executable('bun') || /\bbun\//i.test(env.npm_config_user_agent || ''), taro,
    android: {
      platforms: installed(sdk && join(sdk,'platforms'), /^android-\d+(?:\.\d+)*$/, 'android.jar'),
      buildTools: installed(sdk && join(sdk,'build-tools'), /^\d[.\w-]*$/, win ? 'aapt2.exe' : 'aapt2'),
      pinnedNdk: sdkFile('ndk', NATIVE_ANDROID.ndk, 'source.properties'),
      pinnedCmake: sdkFile('cmake', NATIVE_ANDROID.cmake, 'bin', win ? 'cmake.exe' : 'cmake'),
      jdk: executable('java', javaBin) && executable('javac', javaBin),
      adb: sdkFile('platform-tools', win ? 'adb.exe' : 'adb') || executable('adb'),
      nativeHost,
    },
    ios: { hostOS: os === 'darwin', xcodebuild: os === 'darwin' && executable('xcodebuild'),
      xcrun: os === 'darwin' && executable('xcrun'), cocoapods: os === 'darwin' && executable('pod'), nativeHost },
    weapp: { devtools: wechat.some(file) },
    deviceVerified: false,
  }
}
