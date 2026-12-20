import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdtemp,readFile,readdir,rm,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build } from 'vite'

// 只打包公开按需子路径；探针与下方显式读取业务记录是两件事。
const entry=createRequire(new URL('../package.json',import.meta.url)).resolve('sindremobile/network/status')
if(process.argv.includes('--weapp')){
  const repo=fileURLToPath(new URL('..',import.meta.url))
  const scratch=await mkdtemp(join(tmpdir(),'sm-network-consumer-')),app=join(scratch,'consumer')
  const run=(exe,args,cwd)=>execFileSync(exe,args,{cwd,stdio:'inherit'})
  try{
    run(process.execPath,['cli/index.mjs','create',app],repo)
    await writeFile(join(app,'examples/field-notes/pages/index/index.tsx'),`import {useState} from 'react'
import {View,Button,Text} from '@tarojs/components'
import {network} from 'sindremobile/network/status'
export default function NetworkStatus(){
  const [state,setState]=useState('SM-NET-STATUS')
  const read=async()=>{const result=await network.getStatus();setState(result.ok?result.value:result.reason)}
  return <View><Button onClick={read}>查看连接</Button><Text>{state}</Text></View>
}
`)
    run(process.env.BUN_EXECUTABLE||'bun',['install','--offline','--frozen-lockfile'],app)
    run(process.execPath,['cli/index.mjs','build','weapp'],app)
    const out=join(app,'dist/weapp'),meta=JSON.parse(await readFile(join(out,'app.json'),'utf8'))
    assert.deepEqual(meta.pages,['pages/index/index'])
    const names=(await readdir(out,{recursive:true})).filter(x=>x.endsWith('.js'))
    const js=(await Promise.all(names.map(x=>readFile(join(out,x),'utf8')))).join('\n')
    for(const signature of ['SM-NET-STATUS','network.getStatus','getNetworkType']) assert.ok(js.includes(signature),signature)
    const page=join(out,meta.pages[0]);const sizes=await Promise.all(['.js','.wxml','.json'].map(async ext=>(await readFile(page+ext)).length))
    assert.ok(sizes.every(Boolean));console.log('真实生成项目: 微信业务页“查看连接”已打入，JS/WXML/JSON 字节数',sizes)
  }finally{await rm(scratch,{recursive:true,force:true})}
  process.exit(0)
}
const out=await build({configFile:false,publicDir:false,logLevel:'error',define:{'process.env.TARO_ENV':'"h5"'},
  build:{write:false,lib:{entry,formats:['es'],fileName:'status'}}})
const code=(Array.isArray(out)?out[0]:out).output.find(x=>x.type==='chunk').code
const html='<!doctype html><html lang="zh"><meta charset="utf-8"><title>连接状态验收</title><link rel="icon" href="data:,"><button id="state">查看连接</button><output id="hint"></output><button id="read">读取记录</button><output id="record"></output><script type="module">import {network} from "/status.js";const el=id=>document.getElementById(id);el("state").onclick=async()=>{const r=await network.getStatus();el("hint").textContent=r.ok?r.value:r.reason};el("read").onclick=async()=>{try{const r=await fetch("/records",{cache:"no-store"});el("record").textContent=String(r.status)}catch{el("record").textContent="request_failed"}};document.documentElement.dataset.ready="yes"</script></html>'
let records=0
const server=createServer((req,res)=>{
  if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(html);return}
  if(req.url==='/status.js'){res.writeHead(200,{'Content-Type':'text/javascript'}).end(code);return}
  if(req.url==='/records'){records++;res.writeHead(503,{'Cache-Control':'no-store'}).end();return}
  res.writeHead(404).end()
})
server.listen(0,'127.0.0.1');await once(server,'listening')
let browser
try{
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined})
  const ctx=await browser.newContext(),page=await ctx.newPage()
  const traffic=[],failures=[]
  page.on('request',r=>traffic.push(new URL(r.url()).pathname));page.on('pageerror',e=>failures.push(e.message))
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>document.documentElement.dataset.ready==='yes')
  traffic.length=0
  const status=async expected=>{
    const before=traffic.length
    await page.getByRole('button',{name:'查看连接'}).click()
    await page.waitForFunction(text=>document.querySelector('#hint').textContent===text,expected)
    assert.equal(traffic.length,before,'读本地状态不能发起任何请求')
  }
  const get=async expected=>{
    await page.getByRole('button',{name:'读取记录'}).click()
    await page.waitForFunction(text=>document.querySelector('#record').textContent===text,expected)
  }
  await status('online');await get('503')
  await ctx.setOffline(true);await page.waitForFunction(()=>navigator.onLine===false)
  await status('offline');await get('request_failed')
  await ctx.setOffline(false);await page.waitForFunction(()=>navigator.onLine===true)
  await status('online');await get('503')
  assert.deepEqual(traffic,['/records','/records','/records'])
  assert.equal(records,2,'仅在线的两次显式业务请求到达本地服务')
  assert.deepEqual(failures,[]);console.log('online → offline → online；状态读取零请求；独立读取 503 → 网络失败 → 503。')
}finally{try{await browser?.close()}finally{server.closeAllConnections();server.close()}}
