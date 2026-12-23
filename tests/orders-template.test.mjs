import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import '../templates/orders/service.test.mjs'

test('实际生成订单模板：业务服务不在前端源码树，不引入额外 SDK 依赖',()=>{
  const root=fileURLToPath(new URL('../',import.meta.url)),tmp=mkdtempSync(join(tmpdir(),'mobile-orders-create-')),app=join(tmp,'desk')
  try{
    execFileSync(process.execPath,[join(root,'templates/shop/create.mjs'),app,'orders'])
    const page=join(app,'examples/field-notes/pages/index')
    assert.ok(existsSync(join(page,'adapter.ts')));assert.ok(existsSync(join(app,'demo/service.mjs')))
    assert.equal(existsSync(join(page,'service.mjs')),false);assert.ok(!existsSync(join(page,'art')))
    assert.deepEqual(readFileSync(join(app,'bun.lock')),readFileSync(join(root,'bun.lock')))
    assert.equal(JSON.parse(readFileSync(join(app,'templates/expo/app.json'))).expo.ios.bundleIdentifier,'dev.sindremobile.orderdesk')
  }finally{rmSync(tmp,{recursive:true,force:true})}
})
