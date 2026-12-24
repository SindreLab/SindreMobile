const path = require('node:path')
const { sourceAliases } = require('./public-entries.cjs')
const endpoint = require('./sample-endpoint.cjs')(process.env.SINDRE_FEED_URL)
// 共享/低内存 Runner 可选用 Taro 已内置的 esbuild 压缩器；不改变默认构建。
const lowMemory = process.env.SINDRE_BUILD_LOW_MEMORY === '1' ? { jsMinimizer: 'esbuild' } : {}
module.exports = {
  defineConstants: { __SINDRE_SAMPLE_FEED__: JSON.stringify(endpoint) },
  projectName: 'SindreMobile', designWidth: 375,
  deviceRatio: { 375: 2, 750: 1 }, sourceRoot: 'examples/field-notes',
  outputRoot: process.env.SINDRE_BUILD_OUT || 'dist/' + (process.env.TARO_ENV || 'weapp'),
  framework: 'react', compiler: process.env.TARO_ENV !== 'h5' ? 'vite' : {
    type: 'vite',
    // Taro 默认把 node_modules 收进首屏 vendors；只拆出可选的三维渲染器。
    vitePlugins: [{
      name: 'sindre-lazy-graphics', apply: 'build',
      outputOptions(options) {
        const existing = options.manualChunks
        if (existing && typeof existing !== 'function') return null
        return { ...options, manualChunks(id, graph) {
          if (id.split(path.sep).join('/').includes('/node_modules/three/')) return 'graphics-engine'
          return existing && existing.call(this, id, graph)
        } }
      },
    }],
  },
  alias: sourceAliases(path.resolve(__dirname, '..'), require('../package.json').exports, process.env.TARO_ENV === 'h5' ? 'h5' : 'weapp'),
  h5: { ...lowMemory, devServer: { host: '127.0.0.1' }, publicPath: '/', router: { mode: 'hash' } }, mini: { ...lowMemory },
}
