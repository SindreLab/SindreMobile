import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
test('CLI 默认原生项目挂同一个相机宿主，核心项目不用安装 Expo 硬件依赖', () => {
  const app = JSON.parse(read('templates/expo/app.json')).expo
  const native = JSON.parse(read('templates/expo/package.json')).dependencies
  const core = JSON.parse(read('package.json')).dependencies
  const example = JSON.parse(read('qa/camera-expo/package.json')).dependencies
  for (const key of ['expo-camera','expo-image-picker']) {
    assert.equal(native[key],example[key])
    assert.equal(core?.[key],undefined)
    assert.ok(app.plugins.some(x => Array.isArray(x) && x[0] === key))
  }
  const plugin = app.plugins.find(x => x[0] === 'expo-camera')
  assert.equal(plugin[1].barcodeScannerEnabled, true)
  assert.equal(plugin[1].recordAudioAndroid, false)
  assert.match(read('templates/expo/index.js'), /import \{ CameraHost \} from 'sindremobile\/hardware\/camera\/expo'/)
  assert.equal((read('templates/expo/index.js').match(/React\.createElement\(CameraHost\)/g) ?? []).length, 1)
})
