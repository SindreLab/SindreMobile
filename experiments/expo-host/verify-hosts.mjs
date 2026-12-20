import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const host = dirname(fileURLToPath(import.meta.url))
const sandbox = mkdtempSync(join(tmpdir(),'sindremobile-host-prebuild-'))
// 只验证本次创建的临时宿主结构；不改已有工程，不安装 Android SDK/CocoaPods，不运行签名。
try {
  for (const path of ['package.json','app.json','index.js']) copyFileSync(join(host,path),join(sandbox,path))
  symlinkSync(join(host,'node_modules'),join(sandbox,'node_modules'),process.platform==='win32'?'junction':'dir')
  const template = join(host,'node_modules','expo','template.tgz')
  assert.ok(existsSync(template),'请先在本目录锁定安装官方 Expo 包')
  const result = spawnSync(process.execPath,[join(host,'node_modules','expo','bin','cli'),'prebuild','--no-install','--template',template],{
    cwd:sandbox,stdio:'inherit',env:{...process.env,CI:'1',EXPO_OFFLINE:'1',EXPO_NO_TELEMETRY:'1'},
  })
  if (result.status!==0) throw Error('官方原生工程生成失败 / '+(result.status??result.error?.message))
  for (const path of ['android/gradlew','android/gradle/wrapper/gradle-wrapper.properties','android/app/build.gradle','android/app/src/main/AndroidManifest.xml','ios/Podfile'])
    assert.ok(existsSync(join(sandbox,path)),path+' 不存在')
  assert.ok(readFileSync(join(sandbox,'android/app/build.gradle'),'utf8').includes('dev.sindremobile.probe'))
  const xcode = readdirSync(join(sandbox,'ios')).find(name => name.endsWith('.xcodeproj'))
  assert.ok(xcode && existsSync(join(sandbox,'ios',xcode,'project.pbxproj')),'未生成 Xcode 的目标工程')
  console.log(JSON.stringify({androidProject:'generated',iosProject:'generated',apk:false,ipa:false,deviceVerified:false}))
} finally { rmSync(sandbox,{recursive:true,force:true}) }
