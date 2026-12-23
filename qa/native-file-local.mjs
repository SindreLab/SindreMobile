// 真实本机 HTTPS + 临时磁盘；通过正式 RN 子入口调用，用合成宿主替代手机系统弹窗和文件句柄。
// 不修改机器信任库，不读取用户的文件，不访问任何业务地址。
import assert from 'node:assert/strict'
import { fork, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, openSync, unlinkSync, writeSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { file } from '../src/storage/file/index.native.ts'
import { http, HttpError, HttpRequestError } from '../src/network/index.native.ts'
import { TransferError } from '../src/network/transfer/index.native.ts'

const binary = Uint8Array.from({ length: 65553 }, (_, i) => (i * 101) & 255)
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const expected = reason => error => error instanceof TransferError && error.reason === reason
if (process.argv[2] === '--probe') {
  const [, , , origin, cache] = process.argv
  assert.match(origin, /^https:\/\/127\.0\.0\.1:\d+$/)
  let openDialog, dialogCalls = 0, diskWrites = 0, requestCount = 0, readBody = 0
  const chosen = { name: '示例.bin', uri: 'content://synthetic/42', get size() { throw Error('unknown length') } }
  let pick = async () => chosen
  class File {
    static pickFileAsync(uri, mime) {
      assert.equal(uri, undefined); assert.equal(mime, '*/*')
      dialogCalls++; return pick()
    }
    constructor(root, name) {
      assert.equal(root, cache); assert.match(name, /^sindre-[a-z0-9]+-[a-z0-9]+-[a-z0-9]*\.tmp$/)
      this.path = join(root, name); this.uri = pathToFileURL(this.path).href
    }
    create(options) { assert.deepEqual(options, { overwrite:false }); closeSync(openSync(this.path, 'wx')) }
    open(mode) {
      assert.equal(mode, 'w')
      const fd = openSync(this.path, 'r+')
      return { writeBytes: async bytes => { writeSync(fd, bytes); diskWrites++ }, close: () => closeSync(fd) }
    }
    delete() { unlinkSync(this.path) }
  }
  const opts = []
  let fsVersion = '58.0.18'
  globalThis.require = id => {
    if (id === 'expo/package.json') return {version:'58.1.4'}
    if (id === 'expo-file-system/package.json') return {version:fsVersion}
    if (id === 'expo-file-system') return { File, Paths: {cache} }
    if (id === 'expo/fetch') return { fetch: (url, init) => {
      const parsed = new URL(url)
      assert.equal(parsed.origin, origin)
      assert.equal(init.method, 'GET'); assert.equal(init.redirect, 'error'); assert.equal(init.credentials, 'omit')
      assert.equal(init.referrerPolicy, 'no-referrer'); assert.equal(init.body, undefined)
      opts.push(parsed.pathname); requestCount++
      return fetch(url, init)
    } }
    throw Error('unknown fixture')
  }
  const picked = await file.pick()
  assert.deepEqual(picked, {ok:true,value:{name:'示例.bin',path:chosen.uri}})
  assert.equal(requestCount, 0)
  pick = () => new Promise(resolve => { openDialog=resolve })
  const first = file.pick()
  assert.equal((await file.pick()).reason, 'unavailable'); assert.equal(dialogCalls, 2)
  openDialog(chosen); assert((await first).ok)
  for (const [code, reason] of [
    ['ERR_PICKER_CANCELLED','cancelled'], ['ERR_FILE_PICKING_CANCELLED','cancelled'],
    ['ERR_MISSING_PERMISSION','permission_denied'], ['ERR_INVALID_PERMISSION','permission_denied'],
    ['ERR_MISSING_VIEW_CONTROLLER','unavailable'], ['ERR_NOT_RECOGNIZED','execution_failed'],
  ]) {
    pick = async () => { throw Object.assign(Error('private native details'),{code}) }
    const result = await file.pick(); assert.equal(result.reason,reason); assert(!result.message.includes('private'))
  }
  pick = async () => ({uri:origin+'/remote', name:'not-local'})
  assert.equal((await file.pick()).reason, 'execution_failed')
  fsVersion = '0.0.0'
  assert.equal((await file.pick()).reason,'unsupported')
  await assert.rejects(http.download(origin+'/bad-version'),expected('unsupported'))
  fsVersion = '58.0.18'
  const fields = { get file() { readBody++; throw Error('do not open') } }
  await assert.rejects(http.upload(origin+'/no-upload',fields),expected('unsupported'))
  await assert.rejects(http.request(origin+'/no-write',{method:'POST',get json(){readBody++;throw Error('never serialize')}}),
    e => e instanceof HttpRequestError && e.reason==='unsupported_method')
  assert.equal(readBody,0); assert.equal(requestCount,0)
  const pre = new AbortController(); pre.abort()
  await assert.rejects(http.download(origin+'/never',{signal:pre.signal}),expected('cancelled'))
  await assert.rejects(http.download('http://127.0.0.1/no'),expected('invalid_input'))
  assert.equal(requestCount,0)
  const progress=[]
  const downloaded = await http.download(origin+'/case.bin?private=omit', {onProgress:p=>progress.push(p)})
  assert.equal(downloaded.name,'case.bin'); assert.equal(downloaded.size,binary.byteLength)
  assert.deepEqual(new Uint8Array(await readFile(fileURLToPath(downloaded.path))),binary)
  assert(progress.length>0); assert.equal(progress.at(-1).percent,100); assert.equal(progress.at(-1).loaded,binary.byteLength)
  assert(progress.every((p,i) => p.total===binary.byteLength && (!i || p.loaded>=progress[i-1].loaded)))
  const empty = await http.download(origin+'/empty'); assert.equal(empty.size,0)
  const kept = (await readdir(cache)).sort()
  assert.equal(kept.length,2)
  for(const [path, reason] of [['/redirect','execution_failed'],['/partial','execution_failed'],['/short','execution_failed']])
    await assert.rejects(http.download(origin+path),expected(reason))
  await assert.rejects(http.download(origin+'/503'),e=>e instanceof HttpError && e.status===503)
  let cancelTask, marks=0
  cancelTask = http.download(origin+'/cancel', {onProgress:() => { marks++;cancelTask.cancel() }})
  await assert.rejects(cancelTask,expected('cancelled')); assert.equal(marks,1)
  await assert.rejects(http.download(origin+'/timeout',{timeout:400}),expected('timeout'))
  for(let n=0;n<60 && (await readdir(cache)).length!==kept.length;n++) await delay(10)
  assert.deepEqual((await readdir(cache)).sort(),kept)
  assert.deepEqual(opts,['/case.bin','/empty','/redirect','/partial','/short','/503','/cancel','/timeout'])
  assert(diskWrites>1); console.log('NATIVE_FILES_ENTRY_PASS',JSON.stringify({bytes:binary.byteLength,requests:requestCount,
    dialog:'synthetic',partialFiles:0,uploads:0,writes:0,deviceVerified:false}))
} else {
  const dir = await mkdtemp(join(tmpdir(),'sm-native-files-'))
  let server, child, timeout
  try {
    const cache=join(dir,'cache'),key=join(dir,'key.pem'),cert=join(dir,'cert.pem')
    await mkdir(cache)
    const made=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
      '-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{encoding:'utf8'})
    if(made.status!==0) throw Error('无法生成临时本机 HTTPS 证书')
    const counts = new Map(), closed = new Set(), errors=[]
    server=createServer({key:await readFile(key),cert:await readFile(cert)},(req,res)=>{
      try {
        assert.equal(req.method,'GET');assert.equal(req.headers.cookie,undefined);assert.equal(req.headers.authorization,undefined)
        const k=new URL(req.url,'https://127.0.0.1').pathname;counts.set(k,(counts.get(k)??0)+1)
        if(k==='/case.bin'){res.writeHead(200,{'Content-Length':binary.byteLength});res.write(binary.subarray(0,7));setTimeout(()=>res.end(binary.subarray(7)),30);return}
        if(k==='/empty'){res.writeHead(204).end();return}
        if(k==='/redirect'){res.writeHead(307,{Location:'/should-not-follow'}).end();return}
        if(k==='/partial'){res.writeHead(206,{'Content-Range':'bytes 2-3/8'}).end('ab');return}
        if(k==='/503'){res.writeHead(503,{'Retry-After':'0'}).end();return}
        if(k==='/short'){res.writeHead(200,{'Content-Length':100}).write('truncated');setTimeout(()=>res.destroy(),30);return}
        if(k==='/cancel'||k==='/timeout'){
          res.once('close',()=>closed.add(k)); res.writeHead(200);res.write('ongoing');return
        }
        throw Error('unexpected request')
      } catch (e){errors.push(e);if(!res.headersSent)res.writeHead(500);res.end()}
    })
    server.listen(0,'127.0.0.1');await once(server,'listening')
    child=fork(fileURLToPath(import.meta.url),['--probe','https://127.0.0.1:'+server.address().port,cache],{
      env:{...process.env,NODE_EXTRA_CA_CERTS:cert},stdio:['ignore','inherit','inherit','ipc']})
    timeout=setTimeout(()=>child.kill(),15000)
    const [code,signal]=await once(child,'exit');assert.equal(signal,null);assert.equal(code,0)
    if(errors.length)throw errors[0]
    assert.deepEqual(Object.fromEntries(counts),{'/case.bin':1,'/empty':1,'/redirect':1,'/partial':1,'/short':1,'/503':1,'/cancel':1,'/timeout':1})
    for(let n=0;n<30 && closed.size<2;n++) await delay(10)
    assert.deepEqual([...closed].sort(),['/cancel','/timeout'])
    console.log('NATIVE_FILES_LOOPBACK_PASS: 8 GET; 0 writes / 0 redirect targets / both stopped sockets closed')
  }finally{
    clearTimeout(timeout);if(child?.exitCode===null&&!child.killed)child.kill()
    if(server?.listening){const done=new Promise(resolve=>server.close(resolve));server.closeAllConnections();await done}
    await rm(dir,{recursive:true,force:true})
  }
}
