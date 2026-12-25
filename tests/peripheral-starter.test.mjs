import test from 'node:test'
import assert from 'node:assert/strict'
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {EXPO_HOST_FILES,prepareNativeProject} from '../cli/native.mjs'
const repo=fileURLToPath(new URL('..',import.meta.url))
test('可选外设与可见录屏独立装配真实本地 Expo 模块，不要求业务再回库安装',()=>{
  const root=mkdtempSync(join(tmpdir(),'sm-peripheral-starter-'))
  try {
    const source=join(root,'source')
    for (const f of ['package.json','src/theme/tokens.css','native/peripherals','templates/screen-recording',
      ...EXPO_HOST_FILES.map(n=>'templates/expo/'+n)]) {
      mkdirSync(dirname(join(source,f)),{recursive:true})
      cpSync(join(repo,f),join(source,f),{recursive:true})
    }
    mkdirSync(join(source,'templates/expo/node_modules/expo'),{recursive:true})
    mkdirSync(join(source,'examples/field-notes'),{recursive:true})
    for(const [peripheral,screen] of [[false,false],[true,false],[false,true],[true,true]]) {
      const host=join(root,'stage-'+Number(peripheral)+Number(screen))
      prepareNativeProject(source,host,{SINDRE_FEED_URL:'https://example.com/notes',
        SINDRE_SCREEN_RECORD:screen?'1':'0',SINDRE_NATIVE_PERIPHERALS:peripheral?'1':'0'},{install:false})
      const mod=join(host,'modules/sindremobile-peripherals')
      assert.equal(existsSync(mod),peripheral)
      assert.equal(existsSync(join(host,'modules/sindre-screen-recording')),screen)
      if(!peripheral) continue
      const config=JSON.parse(readFileSync(join(mod,'expo-module.config.json'),'utf8'))
      assert.ok(config.android.modules.includes('sindre.mobile.peripherals.MobilePeripheralsModule'))
      assert.ok(config.apple.modules.includes('MobilePeripheralsModule'))
      const manifest=readFileSync(join(mod,'android/src/main/AndroidManifest.xml'),'utf8')
      assert.match(manifest,/TRANSMIT_IR/);assert.doesNotMatch(manifest,/MEDIA_PROJECTION|BIND_ACCESSIBILITY_SERVICE/)
      assert.ok(existsSync(join(mod,'ios/MobilePeripheralsModule.swift')))
      assert.ok(existsSync(join(mod,'android/src/main/java/sindre/mobile/peripherals/UsbSessions.kt')))
      const index=readFileSync(join(host,'index.js'),'utf8')
      assert.match(index,/setNativePeripheralHost\(device\)/);assert.match(index,/setExpoSensorHost\(\{ Proximity: device \}\)/)
    }
  } finally {rmSync(root,{recursive:true,force:true})}
})
