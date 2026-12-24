import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { exportNativeBundle, nativeEnvironment, prepareNativeProject } from '../cli/native.mjs'

const root = fileURLToPath(new URL('..',import.meta.url)), temp = mkdtempSync(join(tmpdir(),'sm-location-qa-'))
const pagePath = 'examples/field-notes/pages/index/index.tsx'
const pageSource = `import { useState } from 'react'
import { Screen, Action, Entry, location, share, clipboard, phone, type LocationFix, type Result } from 'sindremobile'
export default function Consumer() {
  const [status, setStatus] = useState('就绪')
  async function run(name: string, result: Promise<Result<LocationFix | void>>) {
    const r = await result
    setStatus(name + '：' + (r.ok ? (r.value ? [r.value.latitude,r.value.longitude,r.value.crs].join('/') : '成功') : r.reason))
  }
  return <Screen title="系统接口验收">
    <Action onPress={() => run('定位', location.get({timeoutMs:3000}))}>一次定位</Action>
    <Action onPress={() => run('复制', clipboard.copy('SYNTHETIC-COPY'))}>复制样本</Action>
    <Action onPress={() => run('分享文本',share.text('SYNTHETIC-TEXT'))}>分享样本文本</Action>
    <Action onPress={() => run('分享文件',share.file({name:'fixture.txt',blob:new Blob(['SYNTHETIC-FILE'],{type:'text/plain'})}))}>分享样本文件</Action>
    <Action onPress={() => run('号码校验',phone.call('#invalid'))}>检查无效号码</Action>
    <Entry title={status}/>
  </Screen>
}`
let browser, server
async function web() {
  const project = join(temp,'consumer')
  const cmd = (cwd,args) => execFileSync(process.execPath,[join(cwd,'cli/index.mjs'),...args],{cwd,stdio:'inherit',timeout:240_000})
  cmd(root,['create',project])
  writeFileSync(join(project,pagePath),pageSource)
  symlinkSync(join(root,'node_modules'),join(project,'node_modules'),'junction')
  for (const platform of ['weapp','h5']) {
    cmd(project,['build',platform])
    const dir=join(project,'dist',platform)
    const code=readdirSync(dir,{recursive:true}).filter(name=>String(name).endsWith('.js'))
      .map(name=>readFileSync(join(dir,String(name)),'utf8')).join('\n')
    const markers=platform==='weapp'?['getLocation','wgs84','makePhoneCall','setClipboardData','shareFileMessage']:
      ['getCurrentPosition','SYNTHETIC-TEXT','canShare','writeText']
    for (const text of markers) assert.ok(code.includes(text),platform+' misses '+text)
    console.log('Generated public-entry consumer built for '+platform)
  }
  const dist=join(project,'dist/h5')
  server=createServer((req,res)=>{
    try {
      const url=decodeURIComponent(new URL(req.url,'http://localhost').pathname)
      const file=resolve(dist,'.'+(url==='/'?'/index.html':url))
      if (!file.startsWith(dist+sep) || !statSync(file).isFile()) throw Error()
      const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css'}
      res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream'})
      createReadStream(file).pipe(res)
    } catch { res.writeHead(404).end() }
  })
  server.listen(0,'127.0.0.1'); await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined})
  const context=await browser.newContext({geolocation:{latitude:12.25,longitude:-45.75,accuracy:20},serviceWorkers:'block'})
  await context.grantPermissions(['geolocation'],{origin})
  const external=[],errors=[]
  await context.route('**/*',route=>{
    const url=new URL(route.request().url())
    if (url.origin===origin) return route.continue()
    external.push(url.origin);return route.abort()
  })
  await context.addInitScript(()=>{
    // The real Chromium geolocation implementation uses only the synthetic context override.
    const log=window.sindreEvidence={geo:0,copies:[],shares:[]}
    const position=navigator.geolocation.getCurrentPosition.bind(navigator.geolocation)
    Object.defineProperty(navigator.geolocation,'getCurrentPosition',{value:(...a)=>{log.geo++;return position(...a)}})
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{log.copies.push(text)}},configurable:true})
    Object.defineProperty(navigator,'canShare',{value:data=>data.files?.[0]?.name==='fixture.txt',configurable:true})
    Object.defineProperty(navigator,'share',{value:async data=>{
      if(window.cancelSindreShare) throw new DOMException('synthetic cancel','AbortError')
      log.shares.push(data.files ? await data.files[0].text() : data.text)
    },configurable:true})
  })
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message))
  const text=s=>page.getByText(s,{exact:true})
  const tap=async(label,value)=>{await text(label).click();await text(value).waitFor({timeout:8000})}
  await page.goto(origin);await text('就绪').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.sindreEvidence),{geo:0,copies:[],shares:[]})
  await tap('一次定位','定位：12.25/-45.75/WGS84')
  await tap('复制样本','复制：成功'); await tap('分享样本文本','分享文本：成功')
  await tap('分享样本文件','分享文件：成功')
  await page.evaluate(()=>{window.cancelSindreShare=true})
  await tap('分享样本文本','分享文本：cancelled')
  // Invalid input never invokes a phone handler or outside application.
  await tap('检查无效号码','号码校验：execution_failed')
  const cdp=await context.newCDPSession(page)
  const {targetInfo}=await cdp.send('Target.getTargetInfo')
  await cdp.send('Browser.setPermission',{permission:{name:'geolocation'},setting:'denied',origin,browserContextId:targetInfo.browserContextId})
  await tap('一次定位','定位：permission_denied')
  assert.deepEqual(await page.evaluate(()=>window.sindreEvidence),
    {geo:2,copies:['SYNTHETIC-COPY'],shares:['SYNTHETIC-TEXT','SYNTHETIC-FILE']})
  assert.deepEqual(errors,[]);assert.deepEqual(external,[])
  console.log(JSON.stringify({chromium:browser.version(),syntheticLocation:true,locationGrantAndDeny:true,inertClipboardAndShare:true,
    realDialCalls:0,offOriginRequests:0,realDevice:false}))
}

function native() {
  const host=join(temp,'native'),env=nativeEnvironment()
  const expo=prepareNativeProject(root,host,env,{install:false})
  writeFileSync(join(host,pagePath),pageSource)
  for (const platform of ['android','ios']) {
    const dir=join(temp,platform);exportNativeBundle(host,expo,platform,dir,env)
    const manifest=JSON.parse(readFileSync(join(dir,'metadata.json'),'utf8'))
    const path=manifest.fileMetadata[platform].bundle;assert.match(path,/\.hbc$/)
    const map=JSON.parse(readFileSync(join(dir,path+'.map'),'utf8'))
    const sources=map.sources.map(s=>s.replaceAll('\\','/'))
    for(const file of [pagePath,'src/hardware/location/index.native.ts','src/system/actions/index.native.ts']) {
      const i=sources.findIndex(p=>p===file||p.endsWith('/'+file));assert.ok(i>=0,file+' missing')
      assert.equal(map.sourcesContent[i],file===pagePath?pageSource:readFileSync(join(root,file),'utf8'))
    }
    // Keep unconfigured native capabilities and Taro out of the native bundle.
    const unexpected=sources.filter(s=>/(?:^|\/)@tarojs\//.test(s)||/(?:^|\/)node_modules\/expo-(location|sharing)\//.test(s))
    assert.deepEqual(unexpected,[], 'Unexpected unconfigured native dependencies: '+JSON.stringify(unexpected))

    // The default LAN host intentionally binds only user-initiated Clipboard.get/set.
    // Verify the actual bundled template, not only its package manifest or a count.
    const defaultEntry=readFileSync(join(root,'templates/expo/index.js'),'utf8')
    const hostIndex=sources.findIndex((s,i)=>(s==='index.js'||s.endsWith('/index.js'))&&map.sourcesContent[i]===defaultEntry)
    assert.ok(hostIndex>=0,'Bundled default native host missing')
    assert.match(map.sourcesContent[hostIndex],/setNativeActionHosts\s*\(\{\s*clipboard\s*:\s*\{/)
    assert.match(map.sourcesContent[hostIndex],/setStringAsync\s*:\s*text\s*=>\s*require\(['"]expo-clipboard['"]\)\.setStringAsync\(text\)/)
    assert.match(map.sourcesContent[hostIndex],/getStringAsync\s*:\s*\(\)\s*=>\s*require\(['"]expo-clipboard['"]\)\.getStringAsync\(\)/)
    const clipboardPackage=JSON.parse(readFileSync(join(host,'node_modules','expo-clipboard','package.json'),'utf8'))
    assert.equal(clipboardPackage.version,'58.0.4','Review the native Clipboard import closure before changing its version.')
    const clipboardSources=sources.map(s=>s.match(/(?:^|\/)node_modules\/expo-clipboard\/(.+)$/)?.[1]).filter(Boolean)
    // expo-clipboard@58.0.4 native entry: Clipboard -> types, ExpoClipboard, utils/options,
    // ClipboardPasteButton -> ExpoClipboardPasteButton. Accept JS or original TS source-map names,
    // not the Web implementation or an arbitrary number of dependency paths.
    const clipboardModules=clipboardSources.map(s=>s.replace(/^(build|src)\//,'').replace(/\.(js|jsx|ts|tsx)$/,'')).sort()
    const expectedClipboardModules=['Clipboard','Clipboard.types','ClipboardPasteButton','ExpoClipboard','ExpoClipboardPasteButton','utils/options'].sort()
    console.log(JSON.stringify({platform,unconfiguredOptionalModules:unexpected,configuredClipboardVersion:clipboardPackage.version,configuredClipboardSources:clipboardSources}))
    assert.deepEqual(clipboardModules,expectedClipboardModules,'Unexpected Clipboard native module closure')
    console.log(JSON.stringify({platform,hermesBytes:statSync(join(dir,path)).size,optionalModulesBundled:0,configuredClipboardModules:clipboardSources.length,bundledEntrypoints:true,deviceVerified:false}))
  }
}
try { if(process.argv.includes('--native')) native();else await web() }
finally {
  await browser?.close()
  if(server?.listening) await new Promise(done=>server.close(done))
  rmSync(temp,{recursive:true,force:true})
}
