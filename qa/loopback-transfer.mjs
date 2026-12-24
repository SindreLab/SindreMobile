// 仅 QA：两个临时回环 HTTPS 服务，不监听局域网接口，不读取待传文件，不导入应用。
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import {createRequire} from 'node:module'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { Agent, createServer, request } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLocalTransfer, createLocalReceiver } from '../src/connect/index.ts'

const host = '127.0.0.1'
const api = '/api/localsend/v2'
const limit = 2 * 1024 * 1024
const hash = data => createHash('sha256').update(data).digest('hex')
const delay = set => new Promise(resolve=>set(resolve))
const deferred = () => {
  let done
  const value = delay(resolve=>{done=resolve})
  return {value,done}
}
const sample = (n,salt) => Buffer.from(Uint8Array.from({length:n}, (_,i)=>(i*19+salt)%256))

async function identity(dir, id) {
  const keyPath=join(dir,id+'.key'), certPath=join(dir,id+'.pem')
  execFileSync('openssl', ['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-nodes',
    '-keyout',keyPath,'-out',certPath,'-days','1','-subj','/CN='+id,
    '-addext','subjectAltName=IP:'+host,
    '-addext','extendedKeyUsage=serverAuth,clientAuth'], {stdio:'ignore'})
  const key=await readFile(keyPath), cert=await readFile(certPath)
  const fingerprint=new X509Certificate(cert).fingerprint256
  return {id,key,cert,fingerprint,alias:'合成验收 '+id}
}
async function bodyOf(stream, max) {
  const chunks=[]
  let size=0
  for await (const chunk of stream) {
    size+=chunk.length
    if(size>max) throw new Error('QA buffer limit')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
function respond(res,status,payload) {
  if (res.destroyed) return
  if (payload === undefined) {res.writeHead(status).end();return}
  const body=JSON.stringify(payload)
  res.writeHead(status,{'content-type':'application/json','content-length':Buffer.byteLength(body)}).end(body)
}
function eventQueue() {
  const pending=[], waiting=[]
  return {
    emit(value) { if(waiting.length) waiting.shift()(value); else pending.push(value) },
    next() { return pending.length ? Promise.resolve(pending.shift()) : delay(resolve=>waiting.push(resolve)) },
  }
}

async function endpoint(own, opposite, {stopBeforeCommit=false,noTransferNeeded=false} = {}) {
  const incoming=eventQueue(), parts=eventQueue(), cancelled=eventQueue(), offerEnded=eventQueue()
  const audit=[], received=[], sessions=new Map()
  const protectedHttp={ key:own.key,cert:own.cert,ca:opposite.cert,minVersion:'TLSv1.2',rejectUnauthorized:true }
  const server=createServer({...protectedHttp,requestCert:true,requestTimeout:8000}, async (req,res)=>{
    // Node 校验证书；指纹仅用于对应两个独立的回环测试身份。
    const sock=req.socket
    if (req.method!=='POST' || sock.localAddress!==host || sock.remoteAddress!==host || !sock.authorized ||
        sock.getPeerCertificate().fingerprint256!==opposite.fingerprint) {
      respond(res,403);return
    }
    const protocol=sock.getProtocol()
    try {
      const url=new URL(req.url,'https://'+host)
      if(url.pathname===api+'/prepare-upload' && !url.search) {
        const input=JSON.parse((await bodyOf(req,8192)).toString('utf8'))
        const files=Object.values(input.files??{})
        const file=files[0]
        if(files.length!==1 || !file || !/^[\da-f]{64}$/.test(file.sha256) ||
            !Number.isSafeInteger(file.size) || file.size<1 || file.size>limit || file.fileType!=='application/octet-stream' ||
            input.info?.protocol!=='https' || input.info?.version!=='2.2' || input.info?.fingerprint!==opposite.fingerprint.replace(/:/g,'').toLowerCase()) {
          respond(res,400);return
        }
        audit.push({stage:'prepare',tls:protocol,bytes:0})
        const review=deferred()
        const closed=()=>review.done(false)
        res.once('close',closed)
        incoming.emit({ name:file.fileName,size:file.size,decide:value=>review.done(value) })
        const choice=await review.value
        res.off('close',closed)
        offerEnded.emit(choice)
        if (res.destroyed) return
        if (choice!==true) {respond(res,403);return}
        if (noTransferNeeded) {respond(res,204);return}
        if (sessions.size>0) {respond(res,409);return}
        const id=randomUUID(), token=randomUUID()
        sessions.set(id,{id:file.id,file,token})
        respond(res,200,{sessionId:id,files:{[file.id]:token}})
      } else if (url.pathname===api+'/upload') {
        const id=url.searchParams.get('sessionId'), session=sessions.get(id)
        if (!session || session.id!==url.searchParams.get('fileId') || session.token!==url.searchParams.get('token')) {respond(res,403);return}
        if(session.inFlight) {respond(res,409);return}
        session.inFlight=true
        const data=await bodyOf(req,limit)
        audit.push({stage:'upload',tls:protocol,bytes:data.length})
        if(data.length!==session.file.size || hash(data)!==session.file.sha256) {
          // 记录字节数而非文件内容；不接受不匹配的合成文件。
          respond(res,422);return
        }
        if(stopBeforeCommit) {
          const gate=deferred()
          const closed=()=>gate.done(false)
          res.once('close',closed)
          parts.emit({bytes:data.length,commit:()=>gate.done(true)})
          const commit=await gate.value; res.off('close',closed)
          if(commit!==true || res.destroyed || sessions.get(id)!==session) return
        }
        received.push({fileName:session.file.fileName,data})
        sessions.delete(id)
        respond(res,200)
      } else if(url.pathname===api+'/cancel') {
        const id=url.searchParams.get('sessionId')
        sessions.delete(id)
        audit.push({stage:'cancel',tls:protocol,bytes:0})
        respond(res,200)
        cancelled.emit(true)
      } else respond(res,404)
    } catch {respond(res,400)}
  })
  server.listen(0,host)
  await once(server,'listening')
  const addr=server.address()
  assert.equal(addr.address,host)
  return {
    id:own.id,alias:own.alias,port:addr.port,identity:own,received,audit,
    nextOffer:incoming.next,nextPart:parts.next,cancelled:cancelled.next,offerEnded:offerEnded.next,
    sessionCount:()=>sessions.size,
    async close(){
      const closing=delay(resolve=>server.close(resolve))
      server.closeAllConnections()
      await closing
    },
  }
}

function bind(from,to,{outgoing}={}) {
  const httpsAgent=new Agent({keepAlive:false,maxCachedSessions:0}) // 测试直连固定的回环端口，不从代理、DNS 或输入地址选择目标。
  const transfer=createLocalTransfer({channel:{
    mode:'controlled_test',
    peer:{id:to.id,label:to.alias},
    sender:{alias:from.alias,port:from.port,fingerprint:from.identity.fingerprint.replace(/:/g,'').toLowerCase()},
    sha256:hash,
    post(op,signal){
      return new Promise((resolve,reject)=>{
        const allowed = op.phase==='prepare' ? op.path===api+'/prepare-upload' :
          op.path.startsWith(api+'/'+op.phase+'?')
        if (!allowed) {reject(new Error('unexpected fixture route'));return}
        const body=op.phase==='prepare' ? Buffer.from(JSON.stringify(op.body)) :
          op.phase==='upload' ? Buffer.from(outgoing?.(op.body)??op.body) : Buffer.alloc(0)
        const r=request({
          hostname:host,port:to.port,path:op.path,method:'POST',signal,agent:httpsAgent,
          key:from.identity.key,cert:from.identity.cert,ca:to.identity.cert,rejectUnauthorized:true,minVersion:'TLSv1.2',
          headers:{'content-length':body.length,'content-type':op.phase==='prepare'?'application/json':'application/octet-stream'},
        }, async res=>{
          try {
            assert.equal(res.socket.authorized,true)
            assert.equal(res.socket.remoteAddress,host)
            assert.equal(res.socket.getPeerCertificate().fingerprint256,to.identity.fingerprint)
            const data=await bodyOf(res,8192)
            resolve({status:res.statusCode,json:op.phase==='prepare'&&res.statusCode===200?JSON.parse(data.toString('utf8')):undefined})
          } catch (cause) {reject(cause)}
        })
        r.on('error',reject);r.end(body)
      })
    },
  }})
  return {transfer,close:()=>httpsAgent.destroy()}
}

let canonical,temp
before(async ()=>{
  temp=await mkdtemp(join(tmpdir(),'sm-transfer-certs-'))
  canonical=[await identity(temp,'sm-a'),await identity(temp,'sm-b')]
})
after(async ()=>{if(temp) await rm(temp,{recursive:true,force:true})})

async function exercise(behavior, run) {
  let a,b,sender,receiver,timer
  try {
    a=await endpoint(canonical[0],canonical[1])
    b=await endpoint(canonical[1],canonical[0],behavior)
    assert.notEqual(a.port,b.port)
    sender=bind(a,b,behavior); receiver=bind(b,a)
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('回环场景未在 8 秒内完成')),8000)})
    await Promise.race([run(a,b,sender.transfer,receiver.transfer),deadline])
  } finally {
    clearTimeout(timer)
    try {sender?.close();receiver?.close()} finally {await Promise.all([a?.close(),b?.close()])}
  }
}
async function approveOne(to,transfer,name,bytes) {
  const picked=deferred(), dialog=deferred()
  const send=transfer.sendFile({name,bytes},{to:to.id,confirm:review=>{
    assert.deepEqual(review,{peer:{id:to.id,label:to.alias},file:{name,size:bytes.length}})
    dialog.done(true);return picked.value
  }})
  await dialog.value
  assert.deepEqual(to.audit,[])
  picked.done(true)
  const offer=await to.nextOffer()
  assert.deepEqual({name:offer.name,size:offer.size},{name,size:bytes.length})
  assert.deepEqual(to.audit.map(v=>[v.stage,v.bytes]),[['prepare',0]])
  assert.equal(to.sessionCount(),0);assert.equal(to.received.length,0)
  offer.decide(true)
  assert.deepEqual(await send,{ok:true,value:{state:'test_sent',bytes:bytes.length}})
  const delivered=to.received[0]
  assert.equal(delivered.fileName,name);assert.deepEqual(delivered.data,bytes)
  assert.equal(hash(delivered.data),hash(bytes))
  assert.ok(to.audit.every(x=>x.tls==='TLSv1.3'||x.tls==='TLSv1.2'));assert.equal(to.sessionCount(),0)
}

test('两个独立回环监听双向传合成文件；双方同意前零文件字节，结果逐字节和 SHA-256 一致',{timeout:10_000},async ()=>{
  await exercise({},async (a,b,ab,ba)=>{
    const one=sample(131089,7),two=sample(65553,13)
    await approveOne(b,ab,'圆点-样例-A.bin',one)
    await approveOne(a,ba,'几何-样例-B.bin',two)
    assert.deepEqual(b.audit.map(x=>[x.stage,x.bytes]),[['prepare',0],['upload',131089]])
    assert.deepEqual(a.audit.map(x=>[x.stage,x.bytes]),[['prepare',0],['upload',65553]])
    console.log('LOOPBACK_MTLS: A→B 131089 / B→A 65553 bytes; exact bytes and SHA-256 match; zero external targets.')
  })
})
test('接收端明确无需传输时返回 204，发送端不报拒收、不上传或创建会话',{timeout:10_000},async ()=>{
  await exercise({noTransferNeeded:true},async (a,b,ab)=>{
    const send=ab.sendFile({name:'not-needed.bin',bytes:sample(27,3)},{to:b.id,confirm:()=>true})
    const offer=await b.nextOffer()
    offer.decide(true)
    assert.deepEqual(await send,{ok:true,value:{state:'no_transfer_needed',bytes:0}})
    assert.deepEqual(b.audit.map(x=>[x.stage,x.bytes]),[['prepare',0]])
    assert.equal(b.sessionCount(),0);assert.deepEqual(b.received,[])
  })
})

test('发送端拒绝零请求，对端拒绝只有一次准备、零上传',{timeout:10_000},async ()=>{
  await exercise({},async (a,b,ab)=>{
    const file={name:'decline.bin',bytes:sample(13,8)}
    assert.equal((await ab.sendFile(file,{to:b.id,confirm:()=>false})).reason,'cancelled')
    assert.deepEqual(b.audit,[])
    const send=ab.sendFile(file,{to:b.id,confirm:()=>true})
    const offer=await b.nextOffer();offer.decide(false)
    assert.equal((await send).reason,'cancelled')
    assert.deepEqual(b.audit.map(x=>[x.stage,x.bytes]),[['prepare',0]])
    assert.equal(b.sessionCount(),0);assert.deepEqual(b.received,[])
  })
})
test('对端确认待决时发送端取消；连接关闭后迟到的同意不能接收',{timeout:10_000},async ()=>{
  await exercise({},async (a,b,ab)=>{
    const abort=new AbortController()
    const send=ab.sendFile({name:'pending.bin',bytes:sample(13,8)},{to:b.id,confirm:()=>true,signal:abort.signal})
    const offer=await b.nextOffer()
    abort.abort()
    assert.equal((await send).reason,'cancelled')
    assert.equal(await b.offerEnded(),false);offer.decide(true)
    assert.deepEqual(b.audit.map(x=>x.stage),['prepare'])
    assert.deepEqual(b.received,[]);assert.equal(b.sessionCount(),0)
  })
})
test('已入线的上传可取消等待和发送清理；接收夹具没有提交内容',{timeout:10_000},async ()=>{
  await exercise({stopBeforeCommit:true},async (a,b,ab)=>{
    const abort=new AbortController()
    const bytes=sample(65541,4),send=ab.sendFile({name:'cancel.bin',bytes},{to:b.id,confirm:()=>true,signal:abort.signal})
    const offer=await b.nextOffer();offer.decide(true)
    const part=await b.nextPart();assert.equal(part.bytes,bytes.length)
    abort.abort()
    const result=await send;assert.equal(result.reason,'cancelled');assert.match(result.message,/核对对端/)
    await b.cancelled();part.commit()
    assert.deepEqual(b.audit.map(x=>x.stage),['prepare','upload','cancel'])
    assert.deepEqual(b.received,[]);assert.equal(b.sessionCount(),0)
  })
})
test('受控合成负例校验不符，接收端不提交且发送端不重试',{timeout:10_000},async ()=>{
  await exercise({outgoing:src=>{const bytes=Buffer.from(src);bytes[0]^=1;return bytes}},async (a,b,ab)=>{
    const bytes=sample(31,12),send=ab.sendFile({name:'invalid-integrity.bin',bytes},{to:b.id,confirm:()=>true})
    const offer=await b.nextOffer();offer.decide(true)
    const result=await send;assert.equal(result.reason,'execution_failed');assert.match(result.message,/校验/)
    await b.cancelled()
    assert.deepEqual(b.audit.map(x=>x.stage),['prepare','upload','cancel'])
    assert.deepEqual(b.received,[]);assert.equal(b.sessionCount(),0)
  })
})

// 这一端使用库的 LocalSend 接收状态机，不是上面的独立协议夹具。仅接受指定回环对端的双向证书。
test('标准 HTTPS 客户端连接实际 SDK 接收器：明示身份、子集、含内容和未带摘要的文件并发逐字节一致',async()=>{
  const [from,own]=canonical,received=[],approvals=[]
  let service;const options={key:own.key,cert:own.cert,ca:from.cert,minVersion:'TLSv1.2',rejectUnauthorized:true,requestCert:true}
  const server=createServer(options,async(req,res)=>{
    const tls=req.socket
    if(!tls.authorized||tls.localAddress!==host||tls.remoteAddress!==host||!service){respond(res,403);return}
    const controller=new AbortController(),gone=()=>{if(!res.writableFinished)controller.abort()};res.once('close',gone)
    const incoming={method:req.method,path:req.url,peerCertificate:tls.getPeerCertificate().fingerprint256,signal:controller.signal}
    try{
      const path=req.url.split('?')[0]
      if(path===api+'/upload'){
        const check=service.prepareUploadBody(incoming);if(check.status!==200){respond(res,check.status);return}
        incoming.body=await bodyOf(req,check.bytes)
      }else if(req.method==='POST'){const data=await bodyOf(req,16384);if(data.length)incoming.body=JSON.parse(data)}
      const out=await service.handle(incoming);respond(res,out.status,out.json)
    }catch{respond(res,400)}finally{res.off('close',gone)}
  })
  server.listen(0,host);await once(server,'listening');const port=server.address().port
  const out=createLocalReceiver({self:{label:own.alias,port,fingerprint:own.fingerprint},from:{label:from.alias,fingerprint:from.fingerprint},
    confirm:r=>{approvals.push(r);return r.files.filter(x=>x.name!=='excluded.bin').map(x=>x.id)},onFile:f=>received.push(f)})
  assert.ok(out.ok);service=out.value
  // 独立的标准 HTTPS 客户端，不调用 SDK 的发送器；依据官方 v2 规范请求。仍不是官方手机应用。
  const send=(path,method='POST',body)=>new Promise((resolve,reject)=>{
    const payload=body===undefined?undefined:Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body))
    const r=request({hostname:host,port,path:api+'/'+path,method,agent:false,cert:from.cert,key:from.key,ca:own.cert,minVersion:'TLSv1.2',rejectUnauthorized:true,
      headers:payload?{'content-length':payload.length,'content-type':Buffer.isBuffer(body)?'application/octet-stream':'application/json'}:{}},async res=>{
      try{assert.equal(res.socket.authorized,true);assert.equal(res.socket.getPeerCertificate().fingerprint256,own.fingerprint)
      const data=await bodyOf(res,8192);resolve({status:res.statusCode,json:data.length?JSON.parse(data):undefined})}catch(e){reject(e)}
    });r.on('error',reject);r.end(payload)
  })
  try{
    const data1=sample(131089,77),data2=sample(65553,9)
    const info=(await send('info','GET')).json;assert.equal(info.alias,own.alias)
    const metadata=(id,name,bytes,withHash)=>({id,fileName:name,size:bytes.length,fileType:'application/octet-stream',sha256:withHash?hash(bytes):null})
    const reg={alias:'远端自报名',version:'2.2',deviceModel:null,deviceType:'desktop',fingerprint:from.fingerprint.replace(/:/g,''),port:53317,protocol:'https',download:false}
    assert.equal((await send('register','POST',reg)).status,200)
    const pre=await send('prepare-upload','POST',{info:reg,files:{a:metadata('a','one.bin',data1,true),x:metadata('x','excluded.bin',data1,false),b:metadata('b','two.bin',data2,false)}})
    assert.equal(pre.status,200);assert.deepEqual(Object.keys(pre.json.files).sort(),['a','b'])
    assert.equal(approvals.length,1);assert.equal(approvals[0].from,from.alias);assert.equal(received.length,0)
    const upload=(fileId,body)=>send('upload?'+new URLSearchParams({fileId,sessionId:pre.json.sessionId,token:pre.json.files[fileId]}),'POST',body)
    const replies=await Promise.all([upload('a',data1),upload('b',data2)]);assert.deepEqual(replies.map(r=>r.status),[200,200])
    assert.deepEqual(Buffer.from(received.find(x=>x.item.id==='a').bytes),data1);assert.deepEqual(Buffer.from(received.find(x=>x.item.id==='b').bytes),data2)
    assert.equal((await upload('b',data2)).status,403);assert.equal(received.length,2)
    console.log('RECEIVE_MTLS: 131089 + 65553 bytes, one excluded; per-file authenticated HTTPS. Non-official protocol client, loopback only.')
  }finally{service.close();const done=new Promise(resolve=>server.close(resolve));server.closeAllConnections();await done}
})

test('SDK HTTPS 宿主：12 MiB 以上的文件逐块从客户端发至私有临时目录，应用仅在验完才看见',{timeout:20000},async()=>{
 const {startLocalHttpsReceiver,sendLocalHttpsFile,selectSindreLinkRoute}=await import(createRequire(new URL('../package.json',import.meta.url)).resolve('sindremobile/connect/https-host'))
 const {stat,readdir,unlink}=await import('node:fs/promises'),{createReadStream}=await import('node:fs')
 const {Readable}=await import('node:stream'),{pipeline}=await import('node:stream/promises')
 const {from,own}={from:canonical[0],own:canonical[1]},tmp=await mkdtemp(join(tmpdir(),'sm-https-large-')),ctl=new AbortController()
 const block=sample(48001,17),times=273,size=block.byteLength*times
 const digest=createHash('sha256');for(let n=0;n<times;n++)digest.update(block)
 const sha256=digest.digest('hex'),stored=[],endpoint=await startLocalHttpsReceiver({createReceiver:createLocalReceiver,
  identity:{label:own.id,cert:own.cert,key:own.key},peer:{label:from.id,cert:from.cert},cacheDirectory:tmp,
  confirmListen:({address,from:id})=>address===host&&id===from.id,confirm:r=>r.files.every(x=>x.name==='selected.bin'),onStored:r=>stored.push(r),signal:ctl.signal})
 const wire=(route,payload,length,type)=>new Promise((resolve,reject)=>{
  const r=request({hostname:host,port:endpoint.port,path:api+'/'+route,method:'POST',agent:false,cert:from.cert,key:from.key,ca:own.cert,
    minVersion:'TLSv1.2',rejectUnauthorized:true,headers:{'content-length':length,'content-type':type}},async res=>{
    try{assert.equal(res.socket.authorized,true);const b=await bodyOf(res,8192);resolve({status:res.statusCode,json:b.length?JSON.parse(b):undefined})}catch(e){reject(e)}})
  r.on('error',reject);if(Buffer.isBuffer(payload))r.end(payload);else pipeline(Readable.from(payload),r).catch(reject)
 })
 const ids=async sum=>{const data=Buffer.from(JSON.stringify({info:{protocol:'https',version:'2.2',fingerprint:from.fingerprint},
  files:{one:{id:'one',fileName:'selected.bin',fileType:'application/octet-stream',size,sha256:sum}}}))
  const offer=await wire('prepare-upload',data,data.length,'application/json');assert.equal(offer.status,200);return 'upload?'+new URLSearchParams({sessionId:offer.json.sessionId,fileId:'one',token:offer.json.files.one})}
 function* source(){for(let i=0;i<times;i++)yield block}
 try{
  const approved=await ids(sha256);assert.deepEqual(await readdir(tmp),[]);const result=await wire(approved,source(),size,'application/octet-stream')
  assert.equal(result.status,200);assert.equal(stored.length,1);const out=stored[0];assert.notEqual(out.path.split('/').at(-1),out.name);assert.equal(out.integrity,'sha256')
  assert.equal((await stat(out.path)).size,size);const saved=createHash('sha256');for await(const part of createReadStream(out.path))saved.update(part)
  assert.equal(saved.digest('hex'),sha256);await unlink(out.path)
  const rejected=await wire(await ids('00'.repeat(32)),source(),size,'application/octet-stream')
  assert.equal(rejected.status,422);assert.deepEqual(await readdir(tmp),[]);assert.equal(stored.length,1)
  let opened=0
  const selected={identity:{label:from.id,cert:from.cert,key:from.key},peer:{label:own.id,cert:own.cert,address:host,port:endpoint.port},
   file:{name:'selected.bin',size,sha256,open(){opened++;return Readable.from(source())}},confirm:()=>true,signal:ctl.signal}
  assert.deepEqual(await sendLocalHttpsFile({...selected,confirm:()=>false}),{state:'cancelled',bytes:0})
  const declined=await sendLocalHttpsFile({...selected,file:{...selected.file,name:'declined.bin'}});assert.equal(declined.state,'declined');assert.equal(opened,0)
  const verified=await sendLocalHttpsFile(selected);assert.deepEqual(verified,{state:'received',bytes:size});assert.equal(opened,1)
  const val=createHash('sha256');for await(const part of createReadStream(stored.at(-1).path))val.update(part)
  assert.equal(val.digest('hex'),sha256);await unlink(stored.at(-1).path)
  let routeCalls=0;const link={peer:'owned',getManagedRoute:()=>{routeCalls++;return {up:false}}}
  assert.equal((await selectSindreLinkRoute(link)).reason,'unavailable')
  await assert.rejects(sendLocalHttpsFile({...selected,sindreLink:link}));assert.equal(routeCalls,2);assert.equal(opened,1)
  console.log('STREAM_MTLS: authenticated loopback, '+size+' bytes onto private temporary file, digest checked, mismatched repeat discarded. No user files or external peer.')
 }finally{ctl.abort();endpoint.close();await rm(tmp,{recursive:true,force:true})}
})
