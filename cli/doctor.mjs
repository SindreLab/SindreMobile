import { existsSync, readdirSync, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'

const file = path => {
  try { return !!path && statSync(path).isFile() } catch { return false }
}
function installed(folder, allowed, contains) {
  if (!folder || !existsSync(folder)) return []
  try { return readdirSync(folder).filter(n => allowed.test(n) && file(join(folder,n,contains))).sort() }
  catch { return [] }
}
/** 仅读 SDK 和平台工具的固定位置，不执行 adb、不尝试连设备，不输出私人目录和凭据。 */
export function inspectToolchains({ env = process.env, os = process.platform, taro = null } = {}) {
  const win = os === 'win32'
  const executable = name => (env.PATH || '').split(delimiter).filter(Boolean)
    .some(folder => file(join(folder,name + (win ? '.exe' : ''))))
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT
  const wechat = [env.WECHAT_DEVTOOLS_CLI]
  if (win && env.ProgramFiles) {
    for (const name of ['微信web开发者工具','微信开发者工具'])
      wechat.push(join(env.ProgramFiles,'Tencent',name,'cli.bat'))
  }
  if (os === 'darwin') wechat.push('/Applications/wechatwebdevtools.app/Contents/MacOS/cli')
  return {
    node: process.version, bun: executable('bun') || /\bbun\//i.test(env.npm_config_user_agent || ''), taro,
    android: {
      platforms: installed(sdk && join(sdk,'platforms'),/^android-[0-9]+$/, 'android.jar'),
      buildTools: installed(sdk && join(sdk,'build-tools'),/^\d[.\w-]*$/,win ? 'aapt2.exe' : 'aapt2'),
      adb: (sdk && file(join(sdk,'platform-tools',win ? 'adb.exe' : 'adb'))) || executable('adb'),
      nativeHost: false,
    },
    ios: { hostOS: os === 'darwin', xcodebuild: os === 'darwin' && executable('xcodebuild'), nativeHost: false },
    weapp: { devtools: wechat.some(file) },
    deviceVerified: false,
  }
}
