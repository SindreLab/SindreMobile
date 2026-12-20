const path = require('node:path')
// 示例默认读取项目公开动态。可换成自己的合法 HTTPS 地址；不向端侧打包凭证。
const value = process.env.SINDRE_FEED_URL || 'https://api.github.com/repos/SindreYang/SindreMobile/commits?per_page=3'
let endpoint
try { endpoint = new URL(value) } catch { throw Error('SINDRE_FEED_URL 必须为公开 HTTPS 地址') }
if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password)
  throw Error('SINDRE_FEED_URL 必须为不含账号密码的公开 HTTPS 地址')
module.exports = {
  defineConstants: { __SINDRE_SAMPLE_FEED__: JSON.stringify(endpoint.href) },
  projectName: 'SindreMobile', designWidth: 375,
  deviceRatio: { 375: 2, 750: 1 }, sourceRoot: 'examples/field-notes',
  outputRoot: process.env.SINDRE_BUILD_OUT || 'dist/' + (process.env.TARO_ENV || 'weapp'),
  framework: 'react', compiler: 'vite',
  alias: { sindremobile: path.resolve(__dirname, '../src') },
  h5: { devServer: { host: '127.0.0.1' }, publicPath: '/', router: { mode: 'hash' } }, mini: {},
}
