// 用同一份独立 SDK 消费端构建两端；真实浏览器只连临时 HTTPS 内存服务，不触及业务记录。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tmp = await mkdtemp(join(tmpdir(), 'sindremobile-write-qa-')), cwd = join(tmp, 'consumer')
function run(cmd, args, dir) {
  const r = spawnSync(cmd,args,{cwd:dir,stdio:'inherit',timeout:300000})
  if (r.status !== 0) throw r.error ?? Error(cmd + ' 执行失败')
}
let browser, server
try {
  run(process.execPath,['cli/index.mjs','create',cwd],root)
  await symlink(join(root,'node_modules'),join(cwd,'node_modules'),'junction')
  await writeFile(join(cwd,'examples/field-notes/pages/index/index.tsx'), [
    "import { View } from '@tarojs/components'",
    "import { http } from 'sindremobile'",
    "export default function Probe() { if (typeof window !== 'undefined') Object.assign(window, { testedHttp: http }); return <View>端内 SDK 接口验收</View> }",
  ].join('\n'))
  for (const platform of ['weapp','h5']) run(process.execPath,['cli/index.mjs','build',platform],cwd)
  run('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout','key.pem','-out','cert.pem'],tmp)
  const dir = join(cwd,'dist/h5'), counts = Object.create(null)
  let row, wireError
  server = createServer({key:await readFile(join(tmp,'key.pem')),cert:await readFile(join(tmp,'cert.pem'))}, async (req,res) => {
    try {
      const path = new URL(req.url,'https://localhost').pathname
      if (path.startsWith('/fixture/')) {
        const key = req.method + ' ' + path; counts[key] = (counts[key] ?? 0) + 1
        assert.equal(req.headers.cookie,undefined); assert.equal(req.headers.authorization,undefined)
        if (path === '/fixture/503') { res.writeHead(503).end('fixture text kept private'); return }
        if (path === '/fixture/redirect') { res.writeHead(307,{location:'/fixture/target'}).end(); return }
        if (path.startsWith('/fixture/slow')) return
        if (path !== '/fixture/notes') { res.writeHead(404).end(); return }
        const parts = []; for await (const data of req) parts.push(data)
        const text = Buffer.concat(parts).toString('utf8')
        const meta = {'Content-Type':'application/json','X-Fixture':'public','Allow':'GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS'}
        if (req.method === 'HEAD' || req.method === 'OPTIONS') { res.writeHead(req.method === 'HEAD' ? 200 : 204,meta).end(); return }
        if (req.method === 'DELETE') { row = undefined; res.writeHead(204,meta).end(); return }
        if (['POST','PUT','PATCH'].includes(req.method)) {
          if (req.method === 'POST') assert.equal(req.headers['idempotency-key'],'create-note-01')
          assert.equal(req.headers['x-control'],'sample'); assert.match(req.headers['content-type'],/^application\/json/)
          row = {id:1,...(req.method === 'PATCH' ? row : {}),...JSON.parse(text)}
        }
        res.writeHead(req.method === 'POST' ? 201 : 200,meta).end(JSON.stringify(row ?? null)); return
      }
      const target = resolve(dir,'.'+decodeURIComponent(path === '/' ? '/index.html' : path))
      if (!target.startsWith(dir+sep)) {res.writeHead(404).end();return}
      let bytes; try { bytes=await readFile(target) } catch { res.writeHead(404).end(); return }
      const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css'}[extname(target)]
      res.writeHead(200,{'content-type':mime??'application/octet-stream'}).end(bytes)
    } catch (e) {wireError=e;res.writeHead(500).end()}
  })
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const origin = 'https://127.0.0.1:'+server.address().port
  browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined})
  const ctx=await browser.newContext({ignoreHTTPSErrors:true})
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
  await ctx.addCookies([{name:'synthetic',value:'must-not-send',url:origin}])
  const page=await ctx.newPage(), errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!!window.testedHttp)
  const values=await page.evaluate(async () => {
    const h=window.testedHttp,u=location.origin+'/fixture/',n=u+'notes',headers={'X-Control':'sample'}
    const created=await h.post(n,{title:'初稿'},{headers,idempotencyKey:'create-note-01'})
    const replaced=await h.request(n,{method:'PUT',json:{title:'修改'},headers})
    const patched=await h.request(n,{method:'PATCH',json:{ok:true},headers})
    const read=await h.get(n),head=await h.request(n,{method:'HEAD'}),opts=await h.request(n,{method:'OPTIONS'})
    const del=await h.request(n,{method:'DELETE'}),after=await h.get(n)
    const reason=async p=>{try{await p;return 'unexpected-success'}catch(e){return e.status??e.reason}}
    const failed=await reason(h.post(u+'503',{x:1})),redirect=await reason(h.post(u+'redirect',{x:1}))
    const slow=h.request(u+'slow-cancel'),cancelled=reason(slow);setTimeout(()=>slow.cancel(),300)
    const timeout=await reason(h.request(u+'slow-timeout',{timeout:400}))
    return {created,replaced:replaced.data,patched:patched.data,read,head:[head.status,head.headers['x-fixture'],head.data===undefined],
      options:[opts.status,opts.headers.allow],del:[del.status,del.data===undefined],after,failed,redirect,cancelled:await cancelled,timeout}
  })
  if(wireError) throw wireError
  assert.deepEqual(values,{created:{id:1,title:'初稿'},replaced:{id:1,title:'修改'},patched:{id:1,title:'修改',ok:true},
    read:{id:1,title:'修改',ok:true},head:[200,'public',true],options:[204,'GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS'],
    del:[204,true],after:null,failed:503,redirect:'network',cancelled:'cancelled',timeout:'timeout'})
  assert.deepEqual({...counts},{'POST /fixture/notes':1,'PUT /fixture/notes':1,'PATCH /fixture/notes':1,'GET /fixture/notes':2,
    'HEAD /fixture/notes':1,'OPTIONS /fixture/notes':1,'DELETE /fixture/notes':1,'POST /fixture/503':1,'POST /fixture/redirect':1,
    'GET /fixture/slow-cancel':1,'GET /fixture/slow-timeout':1})
  assert.deepEqual(errors,[])
  console.log('HTTP_METHODS_PASS',JSON.stringify({browser:browser.version(),methods:7,writesReplayed:0,requests:counts,weapp:'compiled-only',deviceVerified:false}))
} finally {
  try { await browser?.close() } finally {
    if(server?.listening){const c=new Promise(r=>server.close(r));server.closeAllConnections();await c}
    await rm(tmp,{recursive:true,force:true})
  }
}
