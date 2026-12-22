// 使用与正式样例相同的配置与 CLI，仅在隔离的临时宿主替换业务页面。
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve, dirname, relative } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const root=resolve(dirname(fileURLToPath(import.meta.url)), '..')
const targets=process.argv.slice(2)
if (!targets.length || targets.some(t=>!['h5','weapp'].includes(t))) throw Error('用法：node qa/media-build.mjs h5 weapp')
const parent=join(root,'dist'); mkdirSync(parent,{recursive:true})
const host=mkdtempSync(join(parent,'media-check-'))
for(const file of ['config','src','examples/field-notes','cli','project.config.json','babel.config.js','package.json','tsconfig.json']){
  const dst=join(host,file);mkdirSync(dirname(dst),{recursive:true});cpSync(join(root,file),dst,{recursive:true})
}
symlinkSync(join(root,'node_modules'),join(host,'node_modules'),process.platform==='win32'?'junction':'dir')
copyFileSync(join(root,'examples/media/MediaCheck.tsx'),join(host,'examples/field-notes/pages/index/index.tsx'))
const fixtures=join(host,'examples/field-notes/fixtures');mkdirSync(fixtures)
copyFileSync(join(root,'examples/media/check.mp4'),join(fixtures,'check.mp4'))
const config=join(host,'config/index.js')
writeFileSync(config,readFileSync(config,'utf8')+
  "\nmodule.exports.copy={patterns:[{from:path.resolve(__dirname,'../examples/field-notes/fixtures/check.mp4').split(path.sep).join('/'),to:module.exports.outputRoot+'/fixtures/check.mp4'}]}\n")
for(const platform of targets){
  const build=spawnSync(process.execPath,['cli/index.mjs','build',platform],{cwd:host,stdio:'inherit'})
  if(build.status!==0) process.exit(build.status??1)
  const out=join(host,'dist',platform)
  if(!existsSync(join(out,'fixtures','check.mp4'))) throw Error('缺少测试视频：'+platform)
  console.log('MEDIA_BUILD_'+platform.toUpperCase()+' '+relative(root,out))
}
