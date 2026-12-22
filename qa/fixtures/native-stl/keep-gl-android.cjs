const { appendFile, readFile } = require('node:fs/promises')
const { join } = require('node:path')
const { withDangerousMod } = require('expo/config-plugins')

const marker = '# Expo GL SDK 58 opt-in test host; upstream expo/expo#51951'
const rules = `
${marker}
-keepclassmembers class expo.modules.gl.GLView {
  public <init>(android.content.Context, expo.modules.kotlin.AppContext);
}
-keepclassmembers class expo.modules.gl.GLContext {
  public void flush();
}
`

module.exports = config => withDangerousMod(config, ['android', async mod => {
  const path = join(mod.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro')
  if (!(await readFile(path, 'utf8')).includes(marker)) await appendFile(path, rules, 'utf8')
  return mod
}])
