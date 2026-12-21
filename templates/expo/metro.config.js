const { realpathSync } = require('node:fs')
const { join } = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
// 构建目录只链接隔离的 Expo 依赖，避免误加载外层 Taro 工程的 React。
const dependencies = realpathSync(join(__dirname, 'node_modules'))
config.watchFolders = [...new Set([...config.watchFolders, dependencies])]
const entries = new Map([
  ['sindremobile', 'index'],
  ['sindremobile/network', 'network'],
  ['sindremobile/ui', 'ui'],
  ['sindremobile/hardware/camera', 'hardware/camera'],
])
config.resolver.resolveRequest = (context, name, platform) => {
  const target = entries.get(name)
  return context.resolveRequest(context, target ? join(__dirname, 'src', target) : name, platform)
}
module.exports = config
