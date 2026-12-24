const path = require('node:path')
const { existsSync } = require('node:fs')

/** Taro 与包导出使用同一份真实清单；原生/Node-only 条件不被带进 H5 或微信。 */
function sourceAliases(root, entries, platform) {
  const aliases = []
  for (const [key, entry] of Object.entries(entries ?? {})) {
    if (!(key === '.' || /^\.\/[\w-]+(?:\/[\w-]+)*$/.test(key))) continue
    let target = entry
    while (target && typeof target === 'object' && !Array.isArray(target))
      target = target[platform] ?? target.browser ?? target.import ?? target.default
    if (target === undefined || target === null) continue // 该条件下没有入口，例如 Node 专属 https-host。
    if (typeof target !== 'string' || !/^\.\/src\//.test(target) ||
        !target.slice(2).split('/').every(part => /^[\w.-]+$/.test(part) && part !== '.' && part !== '..') ||
        !/\.(?:[mc]?[jt]sx?)$/.test(target))
      throw new Error('无效的 SDK 源码导出：' + key)
    const filename = path.resolve(root, target)
    const suffix = platform === 'weapp' ? '.weapp' : '.h5'
    const ext = path.extname(filename)
    const adapted = filename.slice(0, -ext.length) + suffix + ext
    const source = existsSync(adapted) ? adapted : filename
    if (!existsSync(source)) throw new Error('缺少 SDK 源码导出：' + key)
    const name = key === '.' ? 'sindremobile' : 'sindremobile/' + key.slice(2)
    aliases.push([name, source])
  }
  if (!aliases.some(([name]) => name === 'sindremobile')) throw new Error('缺少 SindreMobile 主源码入口')
  // Rollup/Vite 的字符串别名可匹配子路径；长路径优先，不能先被主包重写。
  aliases.sort(([a], [b]) => b.length - a.length || a.localeCompare(b))
  return Object.fromEntries(aliases)
}
module.exports = { sourceAliases }
