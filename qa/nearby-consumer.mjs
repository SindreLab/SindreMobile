import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('..',import.meta.url))
const work = await mkdtemp(join(tmpdir(),'sm-nearby-consumer-'))
const app = join(work,'app')
const run = (exe,args,cwd) => execFileSync(exe,args,{cwd,stdio:'inherit'})

const probe = [
  'import { useState } from "react"',
  'import { Action, Entry, Screen } from "sindremobile/ui"',
  'import { createNearby, nearby, localTransfer } from "sindremobile/connect"',
  'let attempted = 0',
  'const simulated = createNearby({ driver: {',
  '  mode: "simulation",',
  '  async discover() { return {ok:true,value:[{id:"demo-local-only",label:"内存测试外设"}]} },',
  '  async pair(req) { attempted++; return {ok:true,value:{requestId:req.requestId,status:"accepted",peerId:"demo-local-only",',
  '    peerConfirmed:true,identityVerified:true,authenticatedTransport:true}} },',
  '} })',
  'export default function NearbyCheck() {',
  '  const [hint,setHint] = useState("SM-LAN-CONSUMER")',
  '  const [peer,setPeer] = useState("")',
  '  const run = async () => {',
  '    const sent = await localTransfer.sendFile({name:"synthetic.bin",bytes:Uint8Array.of(1)}, {to:"demo-local-only",confirm:()=>{throw new Error("No adapter: do not ask consent")}})',
  '    if (process.env.TARO_ENV === "weapp") { setHint(nearby.getCapabilities().mode+" | 互传:"+(sent.ok?"unexpected":sent.reason)); return }',
  '    const base = await nearby.scan(), demo = await simulated.scan()',
  '    if (demo.ok) setPeer(demo.value.peers[0].id)',
  '    setHint((base.ok?"unexpected":base.reason) + " | 模拟:" + (demo.ok?demo.value.peers[0].label:"error")+" | 互传:"+(sent.ok?"unexpected":sent.reason))',
  '  }',
  '  const pair = async (agree:boolean) => {',
  '    const r = await simulated.pair(peer,{confirm:()=>agree})',
  '    setHint((r.ok?r.value.state:r.reason)+":"+attempted)',
  '  }',
  '  return <Screen title="局域网契约验证"><Action onPress={run}>检查发现能力</Action>',
  '    {peer && <><Action onPress={()=>pair(false)}>取消测试配对</Action>',
  '    <Action onPress={()=>pair(true)}>确认模拟配对</Action></>}',
  '    <Entry title={hint}/></Screen>',
  '}',
].join('\n')

async function browserProof(root) {
  const { chromium } = await import('playwright-core')
  const mime = { '.html':'text/html;charset=utf-8', '.css':'text/css', '.js':'application/javascript' }
  const server = createServer(async (req,res) => {
    try {
      const name = decodeURIComponent(new URL(req.url,'http://localhost').pathname)
      const file = resolve(root,'.'+(name==='/'?'/index.html':name))
      if (!file.startsWith(root+sep) || !(await stat(file)).isFile()) throw Error()
      res.writeHead(200,{'Content-Type': mime[extname(file)] || 'application/octet-stream'})
      createReadStream(file).pipe(res)
    } catch { res.writeHead(404).end() }
  })
  server.listen(0,'127.0.0.1'); await once(server,'listening')
  const origin = 'http://127.0.0.1:'+server.address().port
  let browser
  try {
    browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined})
    const page = await browser.newPage({viewport:{width:390,height:844}})
    const errors=[],requests=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.route('**/*', route => {
      if (!route.request().url().startsWith(origin+'/')) {
        errors.push('unexpected external request');return route.abort()
      }
      return route.continue()
    })
    await page.goto(origin)
    await page.getByText('SM-LAN-CONSUMER',{exact:true}).waitFor()
    page.on('request', req => requests.push(new URL(req.url()).pathname))
    await page.getByRole('button',{name:'检查发现能力'}).click()
    await page.getByText('unsupported | 模拟:内存测试外设 | 互传:unsupported',{exact:true}).waitFor()
    await page.getByRole('button',{name:'取消测试配对'}).click()
    await page.getByText('cancelled:0',{exact:true}).waitFor()
    await page.getByRole('button',{name:'确认模拟配对'}).click()
    await page.getByText('simulated:1',{exact:true}).waitFor()
    assert.deepEqual(requests,[])
    assert.deepEqual(errors,[])
    console.log('H5 真浏览器：默认发现和互传明确 unsupported；模拟发现；取消后0次驱动调用、显式同意后1次且仅标记 simulated；零动作请求。')
  } finally { try { await browser?.close() } finally { server.closeAllConnections();server.close() } }
}
try {
  run(process.execPath,['cli/index.mjs','create',app],repo)
  await writeFile(join(app,'examples/field-notes/pages/index/index.tsx'),probe+'\n')
  run(process.env.BUN_EXECUTABLE||'bun',['install','--offline','--frozen-lockfile'],app)
  for (const target of ['weapp','h5']) {
    run(process.execPath,['cli/index.mjs','build',target],app)
    const root=join(app,'dist',target)
    const js=(await Promise.all((await readdir(root,{recursive:true})).filter(f=>f.endsWith('.js'))
      .map(f=>readFile(join(root,f),'utf8')))).join('\n')
    assert.ok(js.includes('SM-LAN-CONSUMER') && js.includes('localTransfer.sendFile'))
    if(target==='weapp') {
      assert.ok(js.includes('startLocalServiceDiscovery') && js.includes('offLocalServiceFound'), '微信产物必须包含实际系统接口桥接')
      const conf=JSON.parse(await readFile(join(root,'app.json'),'utf8'))
      assert.deepEqual(conf.pages,['pages/index/index'])
      assert.ok((await stat(join(root,conf.pages[0]+'.wxml'))).size>0)
    }
    console.log(target,'局域网契约消费编译通过（未运行设备端）')
  }
  if(process.argv.includes('--browser'))await browserProof(join(app,'dist/h5'))
} finally { await rm(work,{recursive:true,force:true}) }
