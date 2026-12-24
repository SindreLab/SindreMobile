import test from 'node:test'
import assert from 'node:assert/strict'
import { createNearby } from '../src/connect/index.ts'

const ok = value => ({ ok: true, value })
const p = { id:'device-a', label:'测试设备 A' }
const q = { id:'device-b', label:'测试设备 B' }
const fail = (r, reason) => { assert.equal(r.ok, false); assert.equal(r.reason, reason); assert.ok(r.message) }
const pending = () => {
  let release
  const promise = new Promise(resolve => { release=resolve })
  return { promise, release }
}
function reply(request, extra = {}) {
  const { target } = request
  return ok({
    requestId:request.requestId, status:'accepted', peerId:target.kind==='peer'?target.peer.id:'manual-peer',
    ...(target.kind==='address'?{address:target.address}:{}),
    peerConfirmed:true, identityVerified:true, authenticatedTransport:true, ...extra,
  })
}
function make(options = {}) {
  const found = [], pairing = []
  const client = createNearby({ platform:'weapp', peerTtlMs:options.peerTtlMs,
    driver: { mode:options.mode??'simulation',
      async discover(scope) {
        found.push(scope)
        return options.discover ? options.discover(scope) : ok([p,q])
      },
      async pair(scope) {
        pairing.push(scope)
        return options.pair ? options.pair(scope) : reply(scope)
      },
    },
  })
  return { client, found, pairing }
}
test('不配置适配器时四个平台均明确不可用，配置读取不发网络动作', async () => {
  const seen = []
  for (const platform of ['h5','weapp','android','ios']) {
    const client = createNearby({ platform })
    assert.deepEqual(client.getCapabilities(),{ platform, mode:'unsupported', discover:false, pair:false, manualAddress:false, advertise:false })
    const scan = await client.scan()
    fail(scan,'unsupported')
    fail(await client.pair('unused',{confirm:()=>assert.fail('不得出现假确认框')}),'unsupported')
    fail(await client.pairAddress('192.168.1.20:12345'), 'unsupported')
    seen.push(scan.message)
    client.clear()
  }
  assert.notEqual(seen[0],seen[1]); assert.notEqual(seen[1],seen[2])
})
test('显式发现只传一个 SDK DNS-SD 服务类型，不读取地址或自动配对', async () => {
  const {client,found,pairing}=make({discover:() => ok([
    { ...p,label:'\u202e 测试设备 A \u001b', address:'not-projected' },
    { ...p },
    { id:'contradiction',label:'标签甲' },
    { id:'contradiction',label:'标签乙' },
    { id:'content invalid',label:'忽略' },
    { ...q,lat:1234 },
  ])})
  assert.deepEqual(found,[])
  const r=await client.scan()
  assert.equal(r.ok,true); assert.equal(r.value.mode,'simulation')
  assert.deepEqual(r.value.peers,[{...p,identity:'unverified'},{...q,identity:'unverified'}])
  assert.ok(Object.isFrozen(r.value.peers)); assert.ok(Object.isFrozen(r.value.peers[0]))
  assert.equal(found.length,1)
  assert.equal(found[0].service,'_sindremobile._tcp.')
  assert.equal(found[0].maxPeers,32)
  assert.ok(found[0].signal instanceof AbortSignal)
  assert.deepEqual(pairing,[])
})
test('发现数量有上限；过大或畸形结果不伪造成功', async () => {
  const forty=Array.from({length:40},(_,i)=>({ id:'id'+i,label:'设备 '+i }))
  const {client}=make({discover:()=>ok(forty)})
  assert.equal((await client.scan()).value.peers.length,32)
  for (const bad of [false, Array.from({length:130},()=>p)]) {
    const invalid=make({discover:()=>ok(bad)}).client
    fail(await invalid.scan(),'execution_failed')
  }
})
test('没选发现结果或没有真实确认，一次配对驱动都不会被调用', async () => {
  const {client,pairing}=make()
  fail(await client.pair(p.id,{confirm:()=>true}),'unavailable')
  await client.scan()
  fail(await client.pair('other',{confirm:()=>true}),'unavailable')
  fail(await client.pair(p.id),'permission_denied')
  fail(await client.pair(p.id,{confirm:()=>false}),'cancelled')
  fail(await client.pair(p.id,{confirm:()=> 'true'}),'cancelled')
  fail(await client.pair(p.id,{confirm:()=>{throw Error('Synthetic privacy detail')}}),'execution_failed')
  assert.equal(pairing.length,0)
})
test('本端按设备明确确认后才调用一次驱动，模拟对端不会标记真实配对', async () => {
  const {client,pairing}=make()
  await client.scan()
  const confirm=pending()
  const waiting=client.pair(q.id,{
    async confirm(target,signal){
      assert.deepEqual(target,{kind:'peer',peer:{...q,identity:'unverified'}})
      assert.equal(signal.aborted,false)
      return confirm.promise
    },
  })
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(pairing.length,0)
  confirm.release(true)
  assert.deepEqual(await waiting,ok({state:'simulated',peerId:q.id}))
  assert.equal(pairing.length,1)
  assert.deepEqual(pairing[0].target,{kind:'peer',peer:{...q,identity:'unverified'}})
})
test('对端拒绝不算成功；设备、请求编号、身份、对端同意与通道认证逐项核对', async () => {
  for(const [wrong,reason] of [
    [{status:'declined'},'cancelled'],
    [{peerId:p.id},'execution_failed'],
    [{requestId:'stale-id'},'execution_failed'],
    [{identityVerified:false},'execution_failed'],
    [{peerConfirmed:false},'execution_failed'],
    [{authenticatedTransport:false},'execution_failed'],
  ]){
    const {client,pairing}=make({ mode:'trusted_transport', pair:scope=>reply(scope,wrong) })
    await client.scan()
    fail(await client.pair(q.id,{confirm:()=>true}),reason)
    assert.equal(pairing.length,1)
  }
})
test('可信适配器合同同时确认身份、当前请求和对端选择时才返回 paired', async () => {
  const {client,pairing}=make({mode:'trusted_transport'})
  await client.scan()
  assert.deepEqual(await client.pair(q.id,{confirm:()=>true}),ok({state:'paired',peerId:q.id}))
  assert.equal(pairing.length,1)
})
test('每次尝试编号隔离，旧的配对结果不能在另一轮重用', async () => {
  let first
  const {client,pairing}=make({pair:scope=>{if(!first)first=reply(scope);return first}})
  await client.scan()
  assert.equal((await client.pair(p.id,{confirm:()=>true})).ok,true)
  fail(await client.pair(p.id,{confirm:()=>true}),'execution_failed')
  assert.notEqual(pairing[0].requestId,pairing[1].requestId)
})
test('手填只能配对一条指定的内网地址；不默认发现，也不改变目标', async () => {
  const {client,found,pairing}=make()
  const exact='192.168.7.20:32123'
  assert.deepEqual(await client.pairAddress(' '+exact+' ',{confirm:target=>{
    assert.deepEqual(target,{kind:'address',address:exact});return true
  }}),ok({state:'simulated',peerId:'manual-peer'}))
  assert.deepEqual(found,[])
  assert.deepEqual(pairing[0].target,{kind:'address',address:exact})
  const changed=make({pair:scope=>reply(scope,{address:'192.168.7.91:32123'})})
  fail(await changed.client.pairAddress(exact,{confirm:()=>true}),'execution_failed')
  assert.equal(changed.pairing.length,1)
})
test('URL、回环、云元数据地址、公共 IPv4、空端口及歧义数字都不会调用适配器', async () => {
  const {client,pairing}=make()
  const bad=['http://192.168.1.20:1','user@10.0.0.1:1','127.0.0.1:80','169.254.169.254:80','8.8.8.8:80',
    '172.32.1.1:80','192.168.1.1:0','192.168.1.1:65536','010.0.0.1:6','10.0.0.1:06','printer.local:23','[::1]:8','10.1.2.3']
  for (const value of bad) fail(await client.pairAddress(value,{confirm:()=>true}),'execution_failed')
  assert.deepEqual(pairing,[])
})
test('发现过期不展示配对确认；确认期间过期也不会发配对请求', async () => {
  let checks=0
  const {client,pairing}=make({peerTtlMs:15})
  await client.scan()
  fail(await client.pair(p.id,{confirm:async ()=>{
    checks++;await new Promise(resolve=>setTimeout(resolve,25));return true
  }}),'unavailable')
  fail(await client.pair(p.id,{confirm:()=>{checks++;return true}}),'unavailable')
  assert.equal(checks,1);assert.equal(pairing.length,0)
})
test('发现取消或超时产生的迟到列表不能覆盖最新结果；拒绝明确保留原因', async () => {
  const late=pending()
  let round=0
  const {client,found,pairing}=make({discover:() => ++round===1 ? ok([q]) : round===2 ? late.promise : ({ok:false,reason:'permission_denied',message:'private'})})
  await client.scan()
  fail(await client.scan({timeoutMs:20}),'unavailable')
  assert.equal(found[1].signal.aborted,true)
  late.release(ok([p]))
  await new Promise(resolve=>setImmediate(resolve))
  fail(await client.pair(p.id,{confirm:()=>true}),'unavailable')
  fail(await client.scan(),'permission_denied')
  assert.equal((await client.pair(q.id,{confirm:()=>true})).ok,true)
  assert.equal(pairing.length,1)
})
test('clear 清掉发现结果、取消尚未确认的配对，不唤出真实连接', async () => {
  const {client,pairing}=make()
  await client.scan()
  const local=pending()
  let dialogSignal
  const call=client.pair(p.id,{confirm:(_,signal)=>{dialogSignal=signal;return local.promise}})
  await new Promise(resolve=>setImmediate(resolve))
  client.clear()
  fail(await call,'cancelled')
  assert.equal(dialogSignal.aborted,true)
  local.release(true)
  await new Promise(resolve=>setImmediate(resolve))
  fail(await client.pair(p.id,{confirm:()=>true}),'unavailable')
  assert.deepEqual(pairing,[])
})
test('已提交给驱动的配对也可取消本地等待，迟到的同意不改变结果、不自动重试', async () => {
  const late=pending()
  const {client,pairing}=make({pair:()=>late.promise})
  await client.scan()
  const controller=new AbortController()
  const job=client.pair(p.id,{confirm:()=>true,signal:controller.signal})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(pairing.length,1)
  controller.abort()
  fail(await job,'cancelled')
  assert.equal(pairing[0].signal.aborted,true)
  late.release(reply(pairing[0]))
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(pairing.length,1)
})
test('同实例并发保护不重启发现；不同实例看不到彼此的发现快照', async () => {
  const list=pending(), a=make({discover:()=>list.promise}), b=make()
  const waiting=a.client.scan()
  fail(await a.client.scan(),'unavailable')
  list.release(ok([p]));await waiting
  fail(await b.client.pair(p.id,{confirm:()=>true}),'unavailable')
  assert.equal(a.found.length,1); assert.equal(b.pairing.length,0)
})
test('外部原始错误、网络目标、地址均不写入警告或返回给用户', async () => {
  const saved=console.warn, logged=[]
  console.warn=(...argv)=>logged.push(argv)
  try {
    const {client}=make({discover:()=>({ok:false,reason:'permission_denied',message:'privacy-sentinel-1'}),
      pair:()=>{throw Error('privacy-sentinel-2 192.168.19.17')}})
    const a=await client.scan()
    const b=await client.pairAddress('192.168.19.17:1111',{confirm:()=>true})
    fail(a,'permission_denied');fail(b,'execution_failed')
    assert.doesNotMatch(JSON.stringify([a,b,logged]),/privacy-sentinel|192\.168\.19\.17/)
  } finally {console.warn=saved}
})
test('无效平台标记不能进入用户提示、公开诊断或日志', async () => {
  const original = console.warn, notices=[]
  console.warn=(...values)=>notices.push(values)
  try {
    const client=createNearby({platform:'SYNTHETIC-CREDENTIAL-PLATFORM'})
    const caps=client.getCapabilities()
    const attempt=await client.scan()
    assert.equal(caps.platform,'unknown')
    fail(attempt,'unsupported')
    assert.doesNotMatch(JSON.stringify([caps,attempt,notices]),/SYNTHETIC-CREDENTIAL-PLATFORM/)
  } finally {console.warn=original}
})
