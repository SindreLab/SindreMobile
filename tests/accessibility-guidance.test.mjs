import assert from 'node:assert/strict'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {accessibility} from 'sindremobile/system/actions'

test('网页只读减少动效，不能推断阅读器或打开系统页面', async () => {
  const before=Object.getOwnPropertyDescriptor(globalThis,'window'), env=process.env.TARO_ENV
  try {
    process.env.TARO_ENV='h5'
    for (const setting of ['reduce','no-preference','unknown']) {
      Object.defineProperty(globalThis,'window',{value:{matchMedia:query=>({matches:query==='(prefers-reduced-motion: '+setting+')'})},configurable:true})
      const result=await accessibility.getStatus()
      if (setting==='unknown') assert.equal(result.reason,'unsupported')
      else assert.deepEqual(result,{ok:true,value:{screenReader:null,reduceMotion:setting==='reduce'}})
    }
    assert.equal((await accessibility.openSettings()).reason,'unsupported')
    process.env.TARO_ENV='weapp'
    assert.equal((await accessibility.getStatus()).reason,'unsupported')
    assert.equal((await accessibility.openSettings()).reason,'unsupported')
  } finally {
    if(before)Object.defineProperty(globalThis,'window',before);else delete globalThis.window
    if(env===undefined)delete process.env.TARO_ENV;else process.env.TARO_ENV=env
  }
})
for (const os of ['ios','android']) {
  test('系统无障碍设置与真实往返语义（受控 RN '+os+'）',()=>{
    const entry=fileURLToPath(new URL('./fixtures/accessibility-guidance.mjs',import.meta.url))
    const r=spawnSync('node',['--conditions=react-native',entry],{env:{...process.env,TEST_PLATFORM:os},encoding:'utf8',timeout:15000})
    assert.equal(r.status,0,[r.stdout,r.stderr,r.error].join('\n'))
  })
}

test('不安装 RN 的 SDK 消费者仍可导入原生动作，只有实际调用才降级',()=>{
  const entry=fileURLToPath(new URL('./fixtures/accessibility-no-native.mjs',import.meta.url))
  const r=spawnSync('node',['--conditions=react-native',entry],{env:process.env,encoding:'utf8',timeout:15000})
  assert.equal(r.status,0,[r.stdout,r.stderr,r.error].join('\n'))
})
