import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
import test from 'node:test'
const fixture=fileURLToPath(new URL('./fixtures/native-wireless/',import.meta.url))
for(const os of ['android','ios']) for(const missing of [false,true]){
  test(`真实包导出/合成 OS：${os} ${missing?'未装可选包':'无线操作、拒绝和资源归属'}`,()=>{
    const result=spawnSync('node',['--conditions=react-native','--import',pathToFileURL(fixture+'hook.mjs').href,fixture+'consumer.mjs'],
      {env:{...process.env,FIXTURE_OS:os,FIXTURE_MISSING:missing?'yes':'no'},encoding:'utf8',timeout:20000})
    assert.equal(result.status,0,result.stdout+result.stderr+' '+String(result.error??''))
  })
}
