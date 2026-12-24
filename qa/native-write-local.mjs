// 仅本机 HTTPS + SDK 原生入口 + 合成系统文件选择器；不访问业务服务，不代表 Android/iOS 真机验收。
import assert from 'node:assert/strict'
import { fork, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, open, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const binary = Uint8Array.from({ length: 65553 }, (_, i) => (i * 73) & 255)
const chunked = Uint8Array.from({ length: 2 * 256 * 1024 + 19 }, (_, i) => (i * 37 + 9) & 255)
if (process.argv[2] === '--probe') {
  const { createClient, http, HttpError, HttpRequestError } = await import('sindremobile/network')
  const { TransferError } = await import('sindremobile/network/transfer')
  const { file } = await import('sindremobile/storage/file')
  const [origin, dir] = process.argv.slice(3)
  assert.match(origin, /^https:\/\/127\.0\.0\.1:\d+$/)
  let starts = 0, opens = 0, closes = 0, pickedName = 'fixture.bin'
  class File {
    static async pickFileAsync() {
      const name = pickedName, path = join(dir, name)
      return { uri: pathToFileURL(path).href, name, open(mode) {
        assert.equal(mode, 'r'); opens++
        const fd = open(path, 'r')
        return { async readBytes(size) {
          const buf = Buffer.alloc(size)
          const { bytesRead } = await (await fd).read(buf, 0, size)
          return buf.subarray(0, bytesRead)
        }, close(){ closes++; void fd.then(f => f.close()) } }
      }}
    }
  }
  // 可选用锁定 Expo SDK 真正的 JS multipart 序列化器，不将 Node socket 当成 OkHttp/URLSession。
  let official
  if (process.env.SINDRE_QA_EXPO_PACKAGE) {
    const dir=process.env.SINDRE_QA_EXPO_PACKAGE
    const meta=JSON.parse(await readFile(join(dir,'package.json'),'utf8'))
    assert.equal(meta.name,'expo');assert.equal(meta.version,'58.1.4')
    const form=pathToFileURL(join(dir,'build/winter/FormData.js')).href
    const encoder=pathToFileURL(join(dir,'build/winter/fetch/convertFormData.js')).href
    // 发布包的 JS 由 Metro 补 .js；仅对该已知的内部导入完成 Node 解析。
    const hook=registerHooks({resolve(id,context,next){
      if(context.parentURL===encoder&&id==='../../utils/blobUtils')return next(id+'.js',context)
      return next(id,context)
    }})
    try{ official={...await import(form),...await import(encoder)} }finally{hook.deregister()}
  }
  const NativeForm = official?.installFormDataPatch(class { _parts = [] })
  if (NativeForm) globalThis.FormData = NativeForm
  globalThis.require = id => {
    if (id === 'expo/package.json') return { version: '58.1.4' }
    if (id === 'expo-file-system/package.json') return { version: '58.0.18' }
    if (id === 'expo-file-system') return { File, Paths:{cache:dir} }
    if (id !== 'expo/fetch') throw Error('not a fixture module')
    return { fetch: async (dest, init) => {
      assert.equal(new URL(dest).origin,origin); assert.equal(init.credentials,'omit'); assert.equal(init.redirect,'error')
      if (NativeForm && init.body instanceof NativeForm) {
        const { body, boundary } = await official.convertFormDataAsync(init.body)
        init = { ...init, body, headers: { ...init.headers, 'content-type':'multipart/form-data; boundary='+boundary } }
      }
      if (init.signal.aborted) throw Error('cancelled')
      starts++; return fetch(dest, init)
    }}
  }
  const hErr = reason => e => e instanceof HttpRequestError && e.reason === reason
  const fErr = reason => e => e instanceof TransferError && e.reason === reason
  const status = code => e => e instanceof HttpError && e.status === code
  const selected = await file.pick(); assert(selected.ok)
  const key = 'public-fixture-01'
  const observed = []
  let refreshes = 0, token = 'fixture-old'
  const client = createClient({ baseURL: origin + '/p1', timeout: 10000,
    auth: { token:()=>token, async refresh(){ refreshes++; token='fixture-new' } },
    before:()=>({'X-Example':'demo'}), after:event=>observed.push(event), retries: 1,
  })
  assert.equal(starts,0);assert.equal(opens,0)
  for (const method of ['POST','PUT','PATCH','DELETE']) {
    const path = origin+'/record', value = { title:method }
    const result = await http.request(path,{method,json:value,idempotencyKey:key})
    assert.equal(result.status,200);assert.equal(result.data.operation,method)
  }
  assert.deepEqual(await http.post(origin+'/record',{ title:'POST' },{idempotencyKey:key}),{operation:'POST'})
  await assert.rejects(http.post(origin+'/record',{ title:'changed' },{idempotencyKey:key}),status(409))
  await assert.rejects(http.request(origin+'/record',{method:'POST',idempotencyKey:key,headers:{'Idempotency-Key':key}}),hErr('invalid_input'))
  await assert.rejects(http.request(origin+'/record',{method:'POST',headers:{'Idempotency-Key':key}}),hErr('unsupported_method'))
  await assert.rejects(http.request(origin+'/record',{method:'POST',idempotencyKey:'bad\nvalue'}),hErr('invalid_input'))
  await assert.rejects(http.request(origin+'/record',{idempotencyKey:key}),hErr('invalid_input'))
  await assert.rejects(http.request(origin+'/redirect',{method:'PUT',json:{demo:true},idempotencyKey:key}),hErr('network'))
  const opts={file:selected.value,field:'scan',form:{caseId:'example'},idempotencyKey:'fixture-file-01'}
  const r=await http.upload(origin+'/upload',opts)
  assert.equal(r,'ok'); assert.equal(await http.upload(origin+'/upload',opts),'ok')
  assert.deepEqual(await Promise.all([client.get('orders'),client.get('/orders')]),[{title:'OK'},{title:'OK'}])
  assert.equal(refreshes,1); assert.equal(observed.length,2)
  assert(observed.every(x=>x.ok && x.status===200 && x.attempts===2 && !('url' in x) && !('headers' in x)))
  await assert.rejects(client.get('../outside'),hErr('invalid_input'))
  let inspected=false
  await assert.rejects(client.post('orders',{toJSON(){inspected=true}}),hErr('unsupported_method'))
  assert.equal(inspected,false)
  pickedName='chunks.bin'
  const chunk = await file.pick(); assert(chunk.ok)
  const progress=[]
  assert.equal(await createClient({baseURL:origin}).upload('chunks',{file:chunk.value,protocol:'tus',onProgress:p=>progress.push(p)}),'')
  assert.deepEqual(progress.map(p=>p.loaded),[262144,524288,chunked.length])
  assert(progress.every(p=>p.total===chunked.length)); assert.equal(progress.at(-1).percent,100)
  await assert.rejects(http.upload(origin+'/chunks',{file:chunk.value,protocol:'tus'}),fErr('invalid_input'))
  const wrong=[]
  await assert.rejects(http.upload(origin+'/bad-offset',{file:chunk.value,protocol:'tus',onProgress:p=>wrong.push(p)}),fErr('execution_failed'))
  assert.deepEqual(wrong,[])
  const before=starts
  await assert.rejects(http.upload(origin+'/upload',{...opts,file:{...selected.value}}),fErr('invalid_input'))
  await assert.rejects(http.upload(origin+'/upload',{...opts,onProgress:()=>assert.fail('不得伪造进度')}),fErr('unsupported'))
  await assert.rejects(http.upload(origin+'/upload',{...opts,field:'bad\r\nfield'}),fErr('invalid_input'))
  await assert.rejects(http.upload(origin+'/upload',{...opts,signal:AbortSignal.abort()}),fErr('cancelled'))
  pickedName='large.bin'
  const large=await file.pick(); assert(large.ok)
  await assert.rejects(http.upload(origin+'/upload',{...opts,file:large.value}),fErr('invalid_input'))
  assert.equal(starts,before)
  const waiting=once(process,'message')
  const waitTask=http.upload(origin+'/hold',{...opts,idempotencyKey:'fixture-hold'})
  assert.equal((await waiting)[0],'accepted'); waitTask.cancel(); await assert.rejects(waitTask,fErr('cancelled'))
  assert.equal(closes,opens);assert(opens>=4)
  process.disconnect?.()
} else {
  const dir=await mkdtemp(join(tmpdir(),'sm-native-writes-'))
  const key=join(dir,'key.pem'),cert=join(dir,'cert.pem')
  let server,child,timer
  const effects=new Map(),counts=new Map(),errors=[],received=[]
  let offset=0
  try {
    await writeFile(join(dir,'fixture.bin'),binary);await writeFile(join(dir,'chunks.bin'),chunked)
    const large=await open(join(dir,'large.bin'),'w');await large.truncate(8*1024*1024+1);await large.close()
    const ssl=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
      '-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{encoding:'utf8'})
    if(ssl.status!==0)throw Error('生成临时证书失败')
    server=createServer({key:await readFile(key),cert:await readFile(cert)},async(req,res)=>{
      try{
        const path=req.url
        counts.set(path,(counts.get(path)??0)+1)
        assert.equal(req.headers.cookie,undefined)
        const id=req.method+':'+path+':'+req.headers['idempotency-key']
        const chunks=[];for await(const chunk of req)chunks.push(chunk)
        const body=Buffer.concat(chunks)
        if(path==='/p1/orders'){
          assert.equal(req.method,'GET');assert.equal(req.headers['x-example'],'demo')
          if(req.headers.authorization==='Bearer fixture-old'){res.writeHead(401).end();return}
          assert.equal(req.headers.authorization,'Bearer fixture-new');res.writeHead(200).end('{"title":"OK"}');return
        }
        if(path==='/chunks'||path==='/bad-offset'){
          assert.equal(req.headers['tus-resumable'],'1.0.0')
          const n=path==='/chunks'?offset:0
          if(req.method==='HEAD'){res.writeHead(204,{'Tus-Resumable':'1.0.0','Upload-Length':String(chunked.length),'Upload-Offset':String(n),'Cache-Control':'no-store'}).end();return}
          assert.equal(req.method,'PATCH');assert.equal(req.headers['content-type'],'application/offset+octet-stream')
          assert.equal(req.headers['upload-offset'],String(n))
          if(path==='/chunks'){received.push(body);offset+=body.length}
          res.writeHead(204,{'Tus-Resumable':'1.0.0','Upload-Offset':String(path==='/chunks'?offset:5)}).end();return
        }
        if(path==='/redirect'){res.writeHead(307,{Location:'/unexpected'}).end();return}
        if(path==='/hold'){child.send('accepted');return}
        let value,response
        if(path==='/record'){assert.equal(req.headers['idempotency-key'],'public-fixture-01')
          value=body.toString();response=JSON.stringify({operation:req.method})}
        else if(path==='/upload'){
          assert.equal(req.method,'POST');assert.equal(req.headers['idempotency-key'],'fixture-file-01')
          const form=await new Response(body,{headers:{'content-type':req.headers['content-type']}}).formData()
          const selected=form.get('scan');assert.equal(selected.name,'fixture.bin');assert.equal(form.get('caseId'),'example')
          assert.deepEqual(new Uint8Array(await selected.arrayBuffer()),binary)
          value=selected.name+':'+form.get('caseId')+':'+binary.length;response='ok'
        }else throw Error('未预期的请求路径')
        if(effects.has(id)&&effects.get(id)!==value){res.writeHead(409).end();return}
        if(!effects.has(id))effects.set(id,value)
        res.writeHead(200).end(response)
      }catch(e){errors.push(e);res.writeHead(500).end()}
    })
    server.listen(0,'127.0.0.1');await once(server,'listening')
    // 和第三方应用相同地解析包的 react-native 条件导出；不直接导入 src 下的实现。
    await mkdir(join(dir,'node_modules'))
    await symlink(fileURLToPath(new URL('../',import.meta.url)), join(dir,'node_modules','sindremobile'),'junction')
    const consumer=join(dir,'consumer.mjs');await copyFile(fileURLToPath(import.meta.url),consumer)
    child=fork(consumer,['--probe','https://127.0.0.1:'+server.address().port,dir],{
      execArgv:['--conditions=react-native'],env:{...process.env,NODE_EXTRA_CA_CERTS:cert},stdio:['ignore','inherit','inherit','ipc']})
    timer=setTimeout(()=>child.kill(),30000)
    const [code,signal]=await once(child,'exit')
    if(errors.length)throw errors[0]
    assert.equal(signal,null);assert.equal(code,0)
    assert.deepEqual(Object.fromEntries(counts),{'/record':6,'/redirect':1,'/upload':2,'/p1/orders':4,'/chunks':5,'/bad-offset':2,'/hold':1});assert.equal(effects.size,5);assert.deepEqual(new Uint8Array(Buffer.concat(received)),chunked)
    console.log('P1_NATIVE_WRITES_LOOPBACK_PASS: 4 JSON writes + 1 binary upload applied; repeated keys did not duplicate side effects; 65553 multipart bytes and 524307 tus bytes matched; 401 refresh single-flight for two readers; zero redirect targets; nativeDeviceVerified=false')
  }finally{
    clearTimeout(timer);if(child?.exitCode===null&&!child.killed)child.kill()
    if(server?.listening){const done=new Promise(resolve=>server.close(resolve));server.closeAllConnections();await done}
    await rm(dir,{recursive:true,force:true})
  }
}
