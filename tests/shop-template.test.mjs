import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as model from '../templates/shop/app/model.ts'
import { contracts } from '../templates/shop/contracts.mjs'
contracts(model)
const root = fileURLToPath(new URL('..',import.meta.url))
test('商城和会员均可单命令生成；不修改已存在的目录、不加依赖', () => {
  const dir=mkdtempSync(join(tmpdir(),'sm-shop-test-'))
  const call=(...args)=>spawnSync(process.execPath,[join(root,'templates/shop/create.mjs'),...args],{encoding:'utf8'})
  try {
    for (const name of ['shop','member']) {
      const dest=join(dir,name)
      assert.equal(call(dest,name).status,0)
      const page=join(dest,'examples/field-notes/pages/index')
      assert.equal(readFileSync(join(page,'start.ts'),'utf8').includes('= true'),name==='member')
      for(const asset of ['edition','ridge','dune','tide']) assert.ok(existsSync(join(page,'art',asset+'.png')))
      assert.deepEqual(readFileSync(join(dest,'bun.lock')),readFileSync(join(root,'bun.lock')))
      const app=JSON.parse(readFileSync(join(dest,'templates/expo/app.json'),'utf8')).expo
      assert.equal(app.android.package,'dev.sindremobile.fieldpress')
      assert.equal(app.ios.bundleIdentifier,'dev.sindremobile.fieldpress')
      const sentinel=join(dest,'keep.txt');writeFileSync(sentinel,'keep')
      assert.notEqual(call(dest,name).status,0);assert.equal(readFileSync(sentinel,'utf8'),'keep')
      const check=spawnSync(process.execPath,[process.versions.bun ? 'test' : '--test','tests/core.test.mjs'],{cwd:dest,encoding:'utf8'})
      assert.equal(check.status,0,check.stdout+check.stderr)
    }
    const bad=join(dir,'bad');assert.notEqual(call(bad,'unknown').status,0);assert.ok(!existsSync(bad))
  } finally { rmSync(dir,{recursive:true,force:true}) }
})
