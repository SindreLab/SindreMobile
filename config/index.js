const path = require('node:path')
module.exports = {
  projectName: 'SindreMobile', designWidth: 375,
  deviceRatio: { 375: 2, 750: 1 }, sourceRoot: 'examples/field-notes',
  outputRoot: process.env.SINDRE_BUILD_OUT || 'dist/' + (process.env.TARO_ENV || 'weapp'),
  framework: 'react', compiler: 'vite',
  alias: { sindremobile: path.resolve(__dirname, '../src') },
  h5: { publicPath: '/', router: { mode: 'hash' } }, mini: {},
}
