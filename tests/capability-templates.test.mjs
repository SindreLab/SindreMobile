import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,existsSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const cli=new URL('../cli/index.mjs',import.meta.url).pathname
test('文档 12 类真实生成路径 + 2 个补充入口，不覆盖已有项目',()=>{
 const tmp=mkdtempSync(join(tmpdir(),'mobile-templates-'))
 try{for(const mode of ['shop','chat','assistant','transfer','device','camera','media','tools','dashboard','booking','form','map','member','orders']){
 const p=join(tmp,mode);execFileSync(process.execPath,[cli,'create',p,'--template',mode],{stdio:'pipe'});const root=join(p,'examples/field-notes/pages/index')
 assert.ok(existsSync(join(root,'index.tsx')),mode);assert.ok(existsSync(join(p,'templates/expo/index.js')),mode)
 if(mode==='chat'||mode==='transfer'){assert.ok(readFileSync(join(root,'index.tsx'),'utf8').includes('api.chat('));assert.ok(readFileSync(join(root,'view.ts'),'utf8').includes('= '+(mode==='transfer')))}
 if(mode==='assistant')assert.ok(existsSync(join(p,'demo/assistant.mjs')))
 }
 writeFileSync(join(tmp,'map','kept'),'present');assert.notEqual(spawnSync(process.execPath,[cli,'create',join(tmp,'map'),'--template','form']).status,0);assert.equal(readFileSync(join(tmp,'map','kept'),'utf8'),'present')
 }finally{rmSync(tmp,{recursive:true,force:true})}
})
