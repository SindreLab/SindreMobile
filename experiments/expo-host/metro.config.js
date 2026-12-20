const fs = require('node:fs')
const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')
const config = getDefaultConfig(__dirname)
const root = path.resolve(__dirname, '../..')
const css = fs.readFileSync(path.join(root,'src/theme/tokens.css'),'utf8')
const keys = {paper:'paper',panel:'panel',ink:'ink',muted:'muted',line:'line',accent:'accent',onAccent:'on-accent'}
const blocks = [...css.matchAll(/page,\s*:root\s*\{([^}]+)\}/g)].map(x => x[1])
if (blocks.length !== 2) throw Error('未找到共享浅色/深色变量')
const palette = Object.fromEntries(['light','dark'].map((mode,i) => {
  const vars = Object.fromEntries([...blocks[i].matchAll(/--sm-([\w-]+)\s*:\s*([^;]+);/g)].map(x=>[x[1],x[2].trim()]))
  return [mode,Object.fromEntries(Object.entries(keys).map(([name,key])=>{
    if (!vars[key]) throw Error('共享主题缺少 '+key)
    return [name,vars[key]]
  }))]
}))
const generated = path.join(__dirname,'.generated')
fs.mkdirSync(generated,{recursive:true});fs.writeFileSync(path.join(generated,'theme.json'),JSON.stringify(palette))
config.watchFolders = [...new Set([...config.watchFolders, root])]
config.resolver.nodeModulesPaths = [...(config.resolver.nodeModulesPaths || []),path.join(__dirname,'node_modules')]
const hook = path.join(root,'src','network','useRemote.ts')
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === 'sindremobile') return {type:'sourceFile',filePath:path.join(__dirname,'adapters','index.ts')}
  // 实验专用：共享 hook 仍引用原 Taro 传输。成熟后再改成 SDK 的平台适配入口。
  if (name === './index' && context.originModulePath === hook)
    return {type:'sourceFile',filePath:path.join(__dirname,'adapters','network.ts')}
  return context.resolveRequest(context,name,platform)
}
module.exports = config
