// 完整合成应用经过正式 CLI 的原生导出映射；生成 Android/iOS Hermes 和权限声明，不使用设备。
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cpSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,symlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {getNativeExports,getNativePalette,nativeEnvironment} from '../cli/native.mjs'
const repo=fileURLToPath(new URL('..',import.meta.url)), dir=join(repo,'qa/camera-expo')
const m=realpathSync(join(dir,'node_modules')), expo=join(m,'expo'), dist=join(repo,'dist');mkdirSync(dist,{recursive:true})
const host=mkdtempSync(join(dist,'camera-expo-')), read=p=>readFileSync(p,'utf8')
for(const f of ['package.json','bun.lock','index.js','app.json'])cpSync(join(dir,f),join(host,f))
for(const f of ['metro.config.js','babel.config.js'])cpSync(join(repo,'templates/expo',f),join(host,f))
cpSync(join(repo,'examples/camera/index.tsx'),join(host,'example.tsx'))
cpSync(join(repo,'src'),join(host,'src'),{recursive:true})
const pk=JSON.parse(read(join(repo,'package.json')))
writeFileSync(join(host,'sindre-exports.json'),JSON.stringify(getNativeExports(pk.exports)))
writeFileSync(join(host,'src/theme/native-tokens.json'),JSON.stringify(getNativePalette(read(join(repo,'src/theme/tokens.css')))))
symlinkSync(m,join(host,'node_modules'),process.platform==='win32'?'junction':'dir')
const env=nativeEnvironment()
writeFileSync(join(host,'tsconfig.json'),JSON.stringify({compilerOptions:{strict:true,skipLibCheck:true,target:'ES2022',module:'ESNext',moduleResolution:'Bundler',
  moduleSuffixes:['.native',''],jsx:'react-jsx',allowImportingTsExtensions:true,resolveJsonModule:true,noEmit:true},include:['src/hardware/camera/*.native.ts','src/hardware/camera/*.native.tsx']}))
execFileSync(process.execPath,[join(m,'typescript/bin/tsc'),'--noEmit'],{cwd:host,env,stdio:'inherit'})
const run=args=>execFileSync(process.execPath,[join(expo,'bin/cli'),...args],{cwd:host,env,stdio:'inherit'})
for(const platform of ['android','ios']){
  const out=join(host,'bundle-'+platform)
  run(['export','--platform',platform,'--source-maps','--max-workers','2','--output-dir',out])
  const meta=JSON.parse(read(join(out,'metadata.json'))).fileMetadata[platform]
  const buf=readFileSync(join(out,meta.bundle));assert.equal(buf.subarray(0,8).toString('hex'),'c61fbc03c103191f')
  const map=JSON.parse(read(join(out,meta.bundle+'.map'))),src=map.sources.map(p=>p.replaceAll('\\','/'))
  for(const file of ['src/hardware/camera/index.native.ts','src/hardware/camera/expo.native.tsx','src/hardware/camera/expo-driver.ts','src/hardware/camera/access.ts']){
    const i=src.findIndex(p=>p.endsWith(file));assert.notEqual(i,-1,file);assert.equal(map.sourcesContent[i],read(join(repo,file)))
  }
  for(const dep of ['expo-camera','expo-image-picker'])assert.ok(src.some(p=>p.includes('/'+dep+'/')),dep)
  assert.ok(!src.some(p=>p.includes('@tarojs/')||p.endsWith('/hardware/camera/taro.ts')||p.includes('/three/build/')))
  run(['prebuild','--platform',platform,'--no-install','--template',join(expo,'template.tgz')])
  console.log('CAMERA_NATIVE_BUNDLE',JSON.stringify({platform,HermesBytes:buf.length,physicalDevice:false}))
}
const manifest=read(join(host,'android/app/src/main/AndroidManifest.xml'));assert.match(manifest,/android.permission.CAMERA/)
const plist=readdirSync(join(host,'ios')).flatMap(d=>{try{return [read(join(host,'ios',d,'Info.plist'))]}catch{return []}}).join('')
assert.match(plist,/<key>NSCameraUsageDescription<\/key>\s*<string>点击扫码/);assert.match(plist,/<key>NSMicrophoneUsageDescription<\/key>\s*<string>点击有声录像/)
console.log('CAMERA_NATIVE_PROJECTS',JSON.stringify({permissionStrings:true,scanViewOptIn:true,physicalDevice:false}))

