// 原生读取适配的网络验收：Node 子进程通过真实 localhost TLS、注入对等的命名 fetch。
// 不是 Expo 原生网络替身的认证结果；不改变机器信任库，不接入任何业务服务。
import assert from 'node:assert/strict'
import { fork, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadExpoFetch, supportedExpoVersion } from '../src/network/http/expo-fetch.ts'
import { HttpRequestError, makeHttpMethods } from '../src/network/http/request.ts'
import { HttpError } from '../src/network/response.ts'

const origin = process.argv[3]
if (process.argv[2] === '--probe') {
  assert.match(origin, /^https:\/\/127\.0\.0\.1:\d+$/)
  const h = makeHttpMethods(()=>'rn', undefined, () => loadExpoFetch(id =>
    id === 'expo/package.json' ? { version:supportedExpoVersion } : { fetch:globalThis.fetch }))
  const end = path => origin + path
  const r = await h.request(end('/status'))
  assert.deepEqual(r.data,{ note:'仅本机假数据' })
  assert.equal(r.headers['x-fixture'],'sample')
  const head = await h.request(end('/status'),{method:'HEAD'})
  assert.equal(head.status,200); assert.equal(head.data,undefined)
  const opts = await h.request(end('/status'),{method:'OPTIONS'})
  assert.equal(opts.status,204); assert.equal(opts.headers.allow,'GET, HEAD, OPTIONS')
  const expected = reason => e => e instanceof HttpRequestError && e.reason === reason
  for(const [method,code] of [['GET',307],['HEAD',308],['OPTIONS',302]])
    await assert.rejects(h.request(end('/r'+code),{method}),expected('network'))
  await assert.rejects(h.request(end('/503')), e => e instanceof HttpError && e.status===503)
  for(const method of ['POST','PUT','PATCH','DELETE'])
    await assert.rejects(h.request(end('/no-write'),{method,json:{example:'ignored'}}),expected('unsupported_method'))
  const pre = new AbortController(); pre.abort()
  await assert.rejects(h.request(end('/pre-cancel'),{signal:pre.signal}),expected('cancelled'))
  const serverAccepted = once(process,'message')
  const pending = h.request(end('/cancel'))
  assert.equal((await serverAccepted)[0],'can-cancel')
  pending.cancel()
  await assert.rejects(pending,expected('cancelled'))
  await assert.rejects(h.request(end('/timeout'),{timeout:700}),expected('timeout'))
  process.disconnect?.()
} else {
  const dir = await mkdtemp(join(tmpdir(),'sindremobile-native-http-'))
  const keyPath = join(dir,'key.pem'), certPath = join(dir,'cert.pem')
  let server, child, timer
  const seen = Object.create(null), closed = new Set()
  let wireError
  try {
    const openssl = spawnSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
      '-subj','/CN=sindremobile-loopback','-addext','subjectAltName=IP:127.0.0.1',
      '-keyout',keyPath,'-out',certPath],{ encoding:'utf8' })
    if(openssl.status!==0) throw openssl.error ?? Error('无法创建本机临时 HTTPS 证书')
    server = createServer({key:await readFile(keyPath),cert:await readFile(certPath)},(req,res)=>{
      try {
        const path = new URL(req.url,'https://127.0.0.1').pathname, id = req.method + ' ' + path
        seen[id]=(seen[id]??0)+1
        assert.equal(req.headers.cookie,undefined); assert.equal(req.headers.authorization,undefined)
        if(path==='/cancel' || path==='/timeout') {
          res.once('close',()=>closed.add(path))
          res.writeHead(200,{'Content-Type':'application/json'}); res.flushHeaders()
          if(path==='/cancel') child.send('can-cancel')
          return
        }
        if(/^\/r30[278]$/.test(path)){res.writeHead(Number(path.slice(2)),{Location:'/redirect-target'}).end();return}
        if(path==='/503'){res.writeHead(503,{'Retry-After':'0'}).end();return}
        if(path!='/status'){res.writeHead(500).end();return}
        const headers={'Content-Type':'application/json','X-Fixture':'sample','Allow':'GET, HEAD, OPTIONS'}
        res.writeHead(req.method==='OPTIONS'?204:200,headers)
          .end(req.method==='GET'?JSON.stringify({note:'仅本机假数据'}):undefined)
      } catch(e){wireError=e;res.writeHead(500).end()}
    })
    server.listen(0,'127.0.0.1');await once(server,'listening')
    child=fork(fileURLToPath(import.meta.url),['--probe','https://127.0.0.1:'+server.address().port],{
      env:{...process.env,NODE_EXTRA_CA_CERTS:certPath},stdio:['ignore','inherit','inherit','ipc'],
    })
    timer=setTimeout(()=>child.kill(),20000)
    const [code,signal]=await once(child,'exit')
    assert.equal(signal,null); assert.equal(code,0)
    if(wireError) throw wireError
    // 逐个核对请求，任何额外请求（重定向目标、写入、预取消、重试）都会失败。
    assert.deepEqual({...seen},{'GET /status':1,'HEAD /status':1,'OPTIONS /status':1,'GET /r307':1,
      'HEAD /r308':1,'OPTIONS /r302':1,'GET /503':1,'GET /cancel':1,'GET /timeout':1})
    for(let i=0;i<20&&closed.size<2;i++) await new Promise(resolve=>setTimeout(resolve,25))
    assert.deepEqual([...closed].sort(),['/cancel','/timeout'])
    console.log('NATIVE_HTTP_LOOPBACK_PASS',JSON.stringify({host:'Node localhost HTTPS + injected Expo contract',
      runtimeDeviceVerified:false, reads:9, redirectTargets:0, writes:0, stoppedBodies:closed.size}))
  } finally {
    if(timer) clearTimeout(timer)
    if(child?.exitCode===null && !child.killed) child.kill()
    if(server?.listening) { const done = new Promise(resolve=>server.close(resolve));server.closeAllConnections();await done }
    await rm(dir,{recursive:true,force:true})
  }
}
