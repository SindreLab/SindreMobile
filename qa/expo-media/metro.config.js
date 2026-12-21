const { realpathSync } = require('node:fs')
const { join } = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')
const config = getDefaultConfig(__dirname)
if (process.env.SINDRE_EXPO_QA_ENTRY) {
  // 独立验收宿主只链接自己的 Expo 依赖，不链接 Taro 应用。
  config.watchFolders = [...new Set([...config.watchFolders, realpathSync(join(__dirname, 'node_modules'))])]
  config.resolver.resolveRequest = (context, name, platform) => context.resolveRequest(context,
    name === 'sindremobile/media/expo' ? join(__dirname, process.env.SINDRE_EXPO_QA_ENTRY) : name, platform)
}
module.exports = config
