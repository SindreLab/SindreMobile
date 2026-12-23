import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createLocalTransfer, localTransfer } from '../src/connect/index.ts'

const peer = {id:'receiver-b',label:'测试接收端 B'}
const fixture = () => ({ name:'合成数据.bin', bytes:Uint8Array.of(25, 36, 64) })
const approved = { to:peer.id, confirm:()=>true }
const success = {status:200,json:{sessionId:'approved-session',files:{'selected-file':'per-file-proof'}}}
const turn = () => new Promise(resolve=>setImmediate(resolve))
const wait = () => {
  let resolve
  const promise = new Promise(r=>{resolve=r})
  return {resolve,promise}
}
function make({ reply, digest } = {}) {
  const calls = []
  const channel = {
    mode:'controlled_test', peer:{...peer}, sender:{alias:'发送端 A',port:12345,fingerprint:'a'.repeat(64)},
    sha256: digest ?? (bytes=>createHash('sha256').update(bytes).digest('hex')),
    async post(op, signal) {
      calls.push({op,signal})
      return reply ? reply(op,signal) : op.phase === 'prepare' ? success : {status:200}
    },
  }
  const transfer = createLocalTransfer({channel,platform:'weapp'})
  return {channel,calls,transfer}
}
function reason(result, key) {
  assert.equal(result.ok,false); assert.equal(result.reason,key); assert.ok(result.message)
}

test('默认各端上传均明确不可用，也不会调用确认', async () => {
  const invalid = [localTransfer, ...['android','ios','weapp','h5'].map(platform=>createLocalTransfer({platform}))]
  for (const transfer of invalid) {
    assert.equal(transfer.getCapabilities().mode,'unsupported')
    reason(await transfer.sendFile(fixture(),{...approved,confirm:()=>assert.fail('unsupported cannot confirm')}),'unsupported')
  }
})
test('缺少同意、选错或取消均无准备请求，也不调用摘要', async () => {
  const {transfer,calls} = make({digest:()=>assert.fail('do not hash a declined file')})
  reason(await transfer.sendFile(fixture()),'permission_denied')
  reason(await transfer.sendFile(fixture(),{...approved,to:'different',confirm:()=>assert.fail('misselected peer')}),'permission_denied')
  for (const choice of [false,'true',undefined]) {
    reason(await transfer.sendFile(fixture(),{...approved,confirm:()=>choice}),'cancelled')
  }
  assert.equal(calls.length,0)
})
test('确认的目标、文件名和内部字节快照不会被中途替换', async () => {
  const {transfer,calls,channel}=make(), choice=wait()
  const file=fixture()
  channel.peer.id='overwritten-after-binding'
  const running=transfer.sendFile(file,{...approved,confirm:(review,signal)=>{
    assert.deepEqual(review,{peer,file:{name:file.name,size:3}})
    assert.equal(signal.aborted,false)
    assert.ok(Object.isFrozen(review)); assert.ok(Object.isFrozen(review.file)); assert.ok(Object.isFrozen(review.peer))
    return choice.promise
  }})
  file.bytes[0]=99; file.name='new-name.bin'
  await turn(); assert.equal(calls.length,0)
  choice.resolve(true)
  assert.deepEqual(await running,{ok:true,value:{state:'test_sent',bytes:3}})
  assert.deepEqual(calls.map(x=>x.op.phase),['prepare','upload'])
  const body=calls[0].op.body.files['selected-file']
  assert.deepEqual(Object.keys(body).sort(),['fileName','fileType','id','sha256','size'])
  assert.equal(body.fileName,'合成数据.bin')
  assert.equal(body.sha256,createHash('sha256').update(fixture().bytes).digest('hex'))
  assert.deepEqual(calls[1].op.body,fixture().bytes)
})
test('含路径或控制字符、空文件及超过 2 MiB 的输入不会走适配器', async () => {
  const {transfer,calls}=make()
  for (const name of ['../a.bin','folder\\a.bin','C:a','中\u202e文','.','..','foo.','CON.txt',' bad','']) {
    reason(await transfer.sendFile({...fixture(),name},approved),'execution_failed')
  }
  for (const size of [0,2*1024*1024+1]) {
    reason(await transfer.sendFile({...fixture(),bytes:new Uint8Array(size)},approved),'execution_failed')
  }
  assert.equal(calls.length,0)
})
test('接收方拒绝、未选、需要认证、占用或跳转均不会发送文件内容', async () => {
  for (const [status,key] of [[403,'cancelled'],[401,'permission_denied'],[409,'unavailable'],
    [429,'unavailable'],[307,'execution_failed'],[500,'execution_failed']]) {
    const {transfer,calls}=make({reply:()=>({status})})
    reason(await transfer.sendFile(fixture(),approved),key)
    assert.deepEqual(calls.map(x=>x.op.phase),['prepare'])
  }
})
test('准备返回 204 是无需传输，不是拒收或上传成功；不解析文件令牌', async () => {
  const {transfer,calls}=make({reply:()=>({status:204,get json(){assert.fail('204 has no response document')}})})
  const result=await transfer.sendFile(fixture(),approved)
  assert.deepEqual(result,{ok:true,value:{state:'no_transfer_needed',bytes:0}})
  assert.deepEqual(calls.map(x=>x.op.phase),['prepare'])
})
test('不能借额外、缺失或畸形文件凭据替换已选择的文件', async () => {
  for (const json of [undefined,{sessionId:'id',files:{different:'t'}},{sessionId:'id',files:{'selected-file':'t',extra:'t'}},
    {sessionId:'wrong?session',files:{'selected-file':'t'}},{sessionId:'id',files:{'selected-file':'x&unknown'}}]) {
    const {transfer,calls}=make({reply:()=>({status:200,json})})
    reason(await transfer.sendFile(fixture(),approved),'execution_failed')
    assert.deepEqual(calls.map(x=>x.op.phase),['prepare'])
  }
})
test('校验未通过不标成功，最多取消一次，不自动重试上传', async () => {
  const {transfer,calls}=make({reply:op=>op.phase==='prepare'?success:{status:op.phase==='upload'?422:200}})
  const result=await transfer.sendFile(fixture(),approved)
  reason(result,'execution_failed'); assert.match(result.message,/校验/)
  await turn()
  assert.deepEqual(calls.map(x=>x.op.phase),['prepare','upload','cancel'])
})
test('只有对端明确完成的上传响应才返回成功；等待中的 202 不算完成', async () => {
  for (const status of [200,204,202]) {
    const {transfer,calls}=make({reply:op=>op.phase==='prepare'?success:{status}})
    const result=await transfer.sendFile(fixture(),approved)
    await turn()
    if (status===202) {
      reason(result,'execution_failed'); assert.equal(calls.at(-1).op.phase,'cancel')
    } else assert.deepEqual(result,{ok:true,value:{state:'test_sent',bytes:3}})
  }
})
test('取消、超时或同一实例并发不会发出新上传，迟到准备只做撤销', async () => {
  const delayed=wait(), {transfer,calls}=make({reply:op=>op.phase==='prepare'?delayed.promise:{status:200}})
  const abort=new AbortController()
  const sending=transfer.sendFile(fixture(),{...approved,signal:abort.signal})
  await turn()
  reason(await transfer.sendFile(fixture(),approved),'unavailable')
  abort.abort()
  reason(await sending,'cancelled')
  assert.equal(calls[0].signal.aborted,true)
  delayed.resolve(success); await turn()
  assert.deepEqual(calls.map(x=>x.op.phase),['prepare','cancel'])
  let dialogSignal
  reason(await transfer.sendFile(fixture(),{
    ...approved,timeoutMs:20,confirm:(_,signal)=>{dialogSignal=signal;return new Promise(()=>{})},
  }),'unavailable')
  assert.equal(dialogSignal.aborted,true)
  assert.equal(calls.length,2)
})
test('损坏的摘要、原始错误和不可信平台值不进入记录或错误输出', async () => {
  const previous=console.warn, logs=[]
  console.warn=(...values)=>logs.push(values)
  try {
    const broken=make({digest:()=> 'not digest'})
    reason(await broken.transfer.sendFile(fixture(),approved),'execution_failed')
    assert.equal(broken.calls.length,0)
    const {transfer}=make({reply:()=>{throw Error('secret-output-do-not-echo')}})
    const result=await transfer.sendFile(fixture(),approved)
    reason(result,'execution_failed')
    reason(await createLocalTransfer({platform:'raw-private-address'}).sendFile(fixture(),approved),'unsupported')
    assert.doesNotMatch(JSON.stringify([result,logs]),/secret-output-do-not-echo|raw-private-address|合成数据/)
  } finally {console.warn=previous}
})
