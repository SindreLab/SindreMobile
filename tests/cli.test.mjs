import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
const cli = fileURLToPath(new URL('../cli/index.mjs',import.meta.url))
test('create 独立创建示例，不覆盖已有目录', () => {
  const temp = mkdtempSync(join(tmpdir(),'sindremobile-create-'))
  try {
    const app = join(temp,'app')
    execFileSync(process.execPath, [cli,'create',app])
    assert.ok(existsSync(join(app,'examples/field-notes/pages/index/index.tsx')))
    assert.ok(existsSync(join(app,'bun.lock')))
    writeFileSync(join(app,'mine.txt'),'owned')
    assert.notEqual(spawnSync(process.execPath,[cli,'create',app]).status,0)
    assert.ok(existsSync(join(app,'mine.txt')))
    const examples = join(app,'examples')
    mkdirSync(join(examples,'experimental-host','node_modules'),{recursive:true})
    mkdirSync(join(examples,'field-notes','node_modules'),{recursive:true})
    writeFileSync(join(examples,'field-notes','.env.local'),'PRIVATE=fixture-only')
    const starter = join(temp,'starter')
    execFileSync(process.execPath,[join(app,'cli','index.mjs'),'create',starter])
    assert.ok(existsSync(join(starter,'examples','field-notes','pages','index','index.tsx')))
    for (const path of ['experimental-host','field-notes/node_modules','field-notes/.env.local'])
      assert.ok(!existsSync(join(starter,'examples',path)),path+' 不得进入新项目')

  } finally { rmSync(temp,{recursive:true,force:true}) }
})
test('不支持的原生目标和无效参数不能打印构建成功', () => {
  const temp = mkdtempSync(join(tmpdir(),'sindremobile-cli-'))
  try {
    const app = join(temp,'app'); execFileSync(process.execPath,[cli,'create',app])
    const cliCopy = join(app,'cli/index.mjs')
    for (const target of ['android','ios','unknown']) {
      const r = spawnSync(process.execPath,[cliCopy,'build',target],{encoding:'utf8'})
      assert.notEqual(r.status,0)
      assert.doesNotMatch(r.stdout, /"status": "built"/)
    }
  } finally { rmSync(temp,{recursive:true,force:true}) }
})
