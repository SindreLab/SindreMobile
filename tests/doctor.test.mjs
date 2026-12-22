import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,mkdirSync,writeFileSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,dirname } from 'node:path'
import { inspectToolchains } from '../cli/doctor.mjs'
test('未安装 SDK 时不宣称原生、设备通过；不把 Linux 当 iOS 工具环境', () => {
  const x = inspectToolchains({env:{},os:'linux'})
  assert.equal(x.android.nativeHost,false); assert.deepEqual(x.android.platforms,[])
  assert.equal(x.ios.hostOS,false); assert.equal(x.weapp.devtools,false); assert.equal(x.deviceVerified,false)
})
test('按实际文件识别 sdk、adb 和可指定的微信工具，没有任何凭证/路径进入报告', () => {
  const tmp=mkdtempSync(join(tmpdir(),'sm-toolchain-'))
  try {
    const files=['platforms/android-35/android.jar','build-tools/35.0.0/aapt2','platform-tools/adb','wx-cli']
    for (const f of files) { const p=join(tmp,f);mkdirSync(dirname(p),{recursive:true});writeFileSync(p,'fixture') }
    mkdirSync(join(tmp,'platforms','android-34'))
    const info=inspectToolchains({env:{ANDROID_HOME:tmp,WECHAT_DEVTOOLS_CLI:join(tmp,'wx-cli'),SECRET:'secret-test'},os:'linux',taro:'4.3.3'})
    assert.deepEqual(info.android.platforms,['android-35']);assert.deepEqual(info.android.buildTools,['35.0.0'])
    assert.equal(info.android.adb,true);assert.equal(info.weapp.devtools,true);assert.equal(info.android.nativeHost,false)
    assert.ok(!JSON.stringify(info).includes(tmp));assert.ok(!JSON.stringify(info).includes('secret-test'))
  } finally {rmSync(tmp,{force:true,recursive:true})}
})
