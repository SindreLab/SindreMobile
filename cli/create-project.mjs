import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXPO_HOST_FILES, isStarterSource } from './native.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const starterTests = ['browser-http','cli','core','doctor','native-cli'].map(name => 'tests/' + name + '.test.mjs')

/** 生成基础工程，业务模板在同一进程内复用。独占新目录，失败清理。 */
export function createProject(where, { quiet = false } = {}) {
  if (!where) throw Error('用法：node cli/index.mjs create MyApp')
  const dest = resolve(where)
  if (existsSync(dest)) throw Error('目录已存在，不会覆盖：' + dest)
  mkdirSync(dest)
  try {
    for (const file of ['package.json','bun.lock','tsconfig.json','babel.config.js','config','src','cli','examples/field-notes',...starterTests,'.gitignore','project.config.json','docs/P0.md','docs/NATIVE_CLI.md','docs/AI_NATIVE.md','templates/mediapipe','templates/mediapipe-language','templates/speech','templates/screen-recording','native/peripherals','docs/SCREEN_RECORDING.md','docs/DEVICE_CONTROLS.md','docs/PERMISSIONS_AUTOMATION.md','templates/expo/modules',...EXPO_HOST_FILES.map(name => 'templates/expo/' + name)]) {
      mkdirSync(dirname(join(dest,file)), { recursive: true })
      cpSync(join(root, file), join(dest, file), { recursive: true, filter: isStarterSource })
    }
  } catch (e) { rmSync(dest, { recursive: true, force: true }); throw e }
  if (!quiet) console.log('已创建 ' + basename(dest) + '。进入目录后 bun install --frozen-lockfile，再 bun run dev。')
}
