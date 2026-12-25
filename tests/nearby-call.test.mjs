import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { nearby } from '../src/connect/index.ts'

test('无媒体宿主的公开接口不读取设备，不发出邀请',async()=>{
  let asked=0
  assert.deepEqual(nearby.getCallCapabilities(),{audioVideo:false,shareScreen:false,viewScreen:false})
  for(const mode of ['audio','video','screen']){
    const out=await nearby.call({mode,exchange(){asked++},confirm(){asked++;return true}})
    assert.equal(out.reason,'unsupported')
  }
  const ctrl=new AbortController();ctrl.abort()
  assert.equal((await nearby.call({mode:'video',signal:ctrl.signal,exchange(){asked++},confirm(){asked++}})).reason,'cancelled')
  assert.equal((await nearby.call({mode:'video',exchange(){asked++}})).reason,'permission_denied')
  assert.equal((await nearby.call({mode:'other',exchange(){asked++},confirm(){asked++}})).reason,'execution_failed')
  assert.equal(asked,0)
})
test('Android 模板仅声明系统选择和前台服务，iOS 默认不注入屏幕采集',async()=>{
  const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8')
  const config=JSON.parse(await read('templates/expo/app.json')).expo
  assert.ok(config.android.permissions.includes('android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION'))
  assert.ok(config.plugins.includes('./with-call-projection.cjs'))
  const host=await read('templates/expo/index.js')
  assert.match(host,/Platform\.OS === 'android' \? \{captureDisplay:/)
  assert.match(host,/mediaDevices\.getDisplayMedia/);assert.match(host,/stream\.release\(owned\)/)
})
