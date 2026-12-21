const path = require('node:path')
const endpoint = require('./sample-endpoint.cjs')(process.env.SINDRE_FEED_URL)
module.exports = {
  defineConstants: { __SINDRE_SAMPLE_FEED__: JSON.stringify(endpoint) },
  projectName: 'SindreMobile', designWidth: 375,
  deviceRatio: { 375: 2, 750: 1 }, sourceRoot: 'examples/field-notes',
  outputRoot: process.env.SINDRE_BUILD_OUT || 'dist/' + (process.env.TARO_ENV || 'weapp'),
  framework: 'react', compiler: 'vite',
  alias: { sindremobile: path.resolve(__dirname, '../src') },
  h5: { devServer: { host: '127.0.0.1' }, publicPath: '/', router: { mode: 'hash' } }, mini: {},
}
