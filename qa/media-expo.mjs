// 可重复的隔离验收：真实 Expo/Metro/Hermes 与两端原生工程；不启动麦克风、手机或模拟器。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url)), fixture = join(root, 'qa/expo-media'), sample = join(root, 'examples/expo-media')
const modules = realpathSync(join(fixture, 'node_modules')), expo = join(modules, 'expo')
const entry = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).exports['./media/expo']
assert.equal(entry, './src/media/expo/index.ts', '实际 SDK 公开入口')
const dist = join(root, 'dist'); mkdirSync(dist, { recursive: true })
const work = mkdtempSync(join(dist, 'expo-media-')), host = join(work, 'app'), localTmp = join(work, 'tmp')
mkdirSync(host);mkdirSync(localTmp)
for (const file of ['package.json','bun.lock','index.js','app.json','babel.config.js','metro.config.js'])
  cpSync(join(fixture,file),join(host,file))
for (const file of ['App.jsx','binding.js']) cpSync(join(sample,file),join(host,file))
for (const file of ['src/media/expo','src/media/audio/session.ts','src/platform/capability.ts']) {
  mkdirSync(dirname(join(host,file)),{recursive:true})
  cpSync(join(root,file),join(host,file),{recursive:true})
}
cpSync(join(root,'examples/media/check.mp4'),join(host,'check.mp4'))
symlinkSync(modules,join(host,'node_modules'),process.platform==='win32'?'junction':'dir')
const businessLines=readFileSync(join(sample,'App.jsx'),'utf8').trimEnd().split('\n').length
assert.ok(businessLines <= 50, '原生媒体示例业务源码不超过 50 行')
const env={...process.env, CI:'1', NODE_ENV:'production', EXPO_OFFLINE:'1', EXPO_NO_TELEMETRY:'1', EXPO_NO_DOTENV:'1',
  NODE_BINARY:process.execPath, SINDRE_EXPO_QA_ENTRY:entry, TMPDIR:localTmp}
function run(bin,args){
  const r=spawnSync(process.execPath,[bin,...args],{cwd:host,env,stdio:'inherit',windowsHide:true})
  if(r.error||r.status!==0)throw Error('原生检查失败 '+args.join(' ')+'：'+(r.error??r.status))
}
writeFileSync(join(host,'tsconfig.json'), JSON.stringify({ compilerOptions:{ strict:true, skipLibCheck:true, target:'ES2022',
  jsx:'react-jsx', module:'ESNext', moduleResolution:'Bundler', allowJs:true, allowImportingTsExtensions:true,
  noEmit:true, paths:{'sindremobile/media/expo':[entry]} }, include:['src/**/*.ts','src/**/*.tsx','binding.js'] }))
run(join(modules,'typescript/bin/tsc'),[])
const expected=[
  ['binding.js',join(sample,'binding.js')],['App.jsx',join(sample,'App.jsx')],
  ...['src/media/expo/index.ts','src/media/expo/audio.ts','src/media/expo/video.tsx','src/media/audio/session.ts'].map(f=>[f,join(root,f)]),
]
for(const platform of ['android','ios']){
  const out=join(work,platform)
  run(join(expo,'bin','cli'),['export','--platform',platform,'--source-maps','--max-workers','2','--output-dir',out])
  const meta=JSON.parse(readFileSync(join(out,'metadata.json'),'utf8')).fileMetadata[platform]
  assert.match(meta.bundle,/\.hbc$/)
  const bundle=readFileSync(join(out,meta.bundle))
  assert.equal(bundle.subarray(0,8).toString('hex'),'c61fbc03c103191f','实际 Hermes 字节码')
  const map=JSON.parse(readFileSync(join(out,meta.bundle+'.map'),'utf8'))
  const paths=map.sources.map(p=>p.replace(/\\/g,'/'))
  for (const [source,file] of expected) {
    const at=paths.findIndex(p=>p===source || p.endsWith('/'+source))
    assert.notEqual(at,-1,source)
    assert.equal(map.sourcesContent[at],readFileSync(file,'utf8'))
  }
  for(const pkg of ['expo-audio','expo-video','expo-file-system'])
    assert.ok(paths.some(p=>p.includes('/node_modules/'+pkg+'/')||p.startsWith('node_modules/'+pkg+'/')),pkg)
  assert.equal(paths.filter(p=>/(^|\/)node_modules\/react\/index\.js$/.test(p)).length,1,'React 只能有一份')
  assert.ok(!paths.some(p=>/(^|\/)node_modules\/@tarojs\/|src\/media\/(?:audio\/(?:h5|weapp)|video\/index)/.test(p)),'原生产物混入 Taro/H5')
  const testFilm=readFileSync(join(root,'examples/media/check.mp4'))
  assert.ok(meta.assets.some(asset=>readFileSync(join(out,asset.path)).equals(testFilm)),'遗漏合成片')
  console.log('EXPO_MEDIA_BUNDLE', JSON.stringify({platform,bytes:bundle.length,sha256:createHash('sha256').update(bundle).digest('hex'),
    packages:['expo-audio','expo-video','expo-file-system'],businessLines,taro:false,deviceVerified:false}))
  run(join(expo,'bin','cli'),['prebuild','--platform',platform,'--no-install','--template',join(expo,'template.tgz')])
}
const manifest=readFileSync(join(host,'android/app/src/main/AndroidManifest.xml'),'utf8')
assert.match(manifest,/<uses-permission\s+android:name="android\.permission\.RECORD_AUDIO"\s*\/?>/)
for (const name of ['CAMERA','FOREGROUND_SERVICE_MICROPHONE','FOREGROUND_SERVICE_MEDIA_PLAYBACK','READ_MEDIA_AUDIO'])
  assert.doesNotMatch(manifest,new RegExp('<uses-permission(?=[^>]*android:name="android\\.permission\\.'+name+'")(?:(?!tools:node="remove")[^>])*?>'))
assert.doesNotMatch(manifest,/AudioRecordingService|AudioControlsService|foregroundServiceType="microphone"/)
const ios=join(host,'ios')
const plist = readdirSync(ios).map(dir=>join(ios,dir,'Info.plist')).flatMap(path=>{try{return [readFileSync(path,'utf8')]}catch{return []}}).join('\n')
assert.match(plist,/<key>NSMicrophoneUsageDescription<\/key>\s*<string>点击录音后/)
assert.doesNotMatch(plist,/NSCameraUsageDescription/)
if (plist.includes('<key>UIBackgroundModes</key>')) {
  // 官方 expo-video 插件关闭所有后台选项时可能保留一个空数组，不等于开启后台。
  assert.match(plist,/<key>UIBackgroundModes<\/key>\s*<array\s*(?:\/>|>\s*<\/array>)/)
}
assert.match(readFileSync(join(ios,'Podfile'),'utf8'),/use_expo_modules!/)
// 安装了可选 Expo 依赖也不应由默认 create 递归复制进 Taro 应用。
const vanilla = join(work,'default-app')
try {
  run(join(root,'cli/index.mjs'),['create',vanilla])
  assert.ok(!existsSync(join(vanilla,'qa/expo-media')) && !existsSync(join(vanilla,'examples/expo-media/node_modules')))
  const defaultDeps=JSON.parse(readFileSync(join(vanilla,'package.json'),'utf8')).dependencies
  assert.ok(!Object.keys(defaultDeps).some(name=>/^expo(?:-|$)/.test(name)))
} finally {
  // 只清理不再使用的临时 CLI 输出；保留两端真实构建证据。
  rmSync(vanilla,{recursive:true,force:true})
}
console.log('EXPO_MEDIA_NATIVE_PROJECTS '+JSON.stringify({ microphoneOptIn:true,camera:false,backgroundMedia:false,appInstalled:false,defaultAppIncludesExpo:false,work }))
