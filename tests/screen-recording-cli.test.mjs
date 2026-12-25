import test from 'node:test'
import assert from 'node:assert/strict'
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {EXPO_HOST_FILES,prepareNativeProject} from '../cli/native.mjs'
const repo=fileURLToPath(new URL('..',import.meta.url))
test('原生 CLI 默认无录屏权限；明确选装才复制可运行模块和用户同意/停止界面',()=>{
  const base=mkdtempSync(join(tmpdir(),'sm-capture-stage-'))
  try {
    const source=join(base,'source')
    for (const path of ['package.json','src/theme/tokens.css','templates/screen-recording',
      ...EXPO_HOST_FILES.map(x=>'templates/expo/'+x)]) {
      mkdirSync(dirname(join(source,path)),{recursive:true});cpSync(join(repo,path),join(source,path),{recursive:true})
    }
    mkdirSync(join(source,'templates/expo/node_modules/expo'),{recursive:true})
    mkdirSync(join(source,'examples/field-notes'),{recursive:true})
    writeFileSync(join(source,'examples/field-notes/example.ts'),'// 本测试仅验证构建阶段，不进行 Gradle 编译。')
    for(const flag of [undefined,'0','1']){
      const path=join(base,'host-'+String(flag)),env={SINDRE_FEED_URL:'https://example.com/notes',SINDRE_SCREEN_RECORD:flag}
      prepareNativeProject(source,path,env,{install:false})
      const m=join(path,'modules/sindre-screen-recording')
      if(flag!=='1'){assert.equal(existsSync(m),false);continue}
      const manifest=readFileSync(join(m,'android/src/main/AndroidManifest.xml'),'utf8')
      assert.match(manifest,/FOREGROUND_SERVICE_MEDIA_PROJECTION/);assert.match(manifest,/foregroundServiceType="mediaProjection"/)
      assert.equal((manifest.match(/android:exported="false"/g)||[]).length,2)
      assert.doesNotMatch(manifest,/RECORD_AUDIO|INTERNET|EXTERNAL_STORAGE|BIND_ACCESSIBILITY_SERVICE|BOOT_COMPLETED|SYSTEM_ALERT_WINDOW/)
      assert.deepEqual(JSON.parse(readFileSync(join(m,'expo-module.config.json'),'utf8')).platforms,['android'])
      assert.ok(existsSync(join(m,'android/src/main/java/sindre/mobile/screen/CaptureService.java')))
      assert.match(readFileSync(join(path,'index.js'),'utf8'),/setScreenRecordingHost\(projection\)/)
    }
  }finally{rmSync(base,{recursive:true,force:true})}
})
