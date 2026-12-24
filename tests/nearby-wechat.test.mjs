import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
let createNearby

const oldEnv = process.env.TARO_ENV, oldWx = globalThis.wx
const tick = () => new Promise(resolve => setImmediate(resolve))
const service = '_sindremobile._tcp.'
beforeEach(async()=>{ process.env.TARO_ENV='weapp';host();({createNearby}=await import('sindremobile/connect')) })
afterEach(()=>{
  if(oldEnv===undefined) delete process.env.TARO_ENV; else process.env.TARO_ENV=oldEnv
  if(oldWx===undefined) delete globalThis.wx; else globalThis.wx=oldWx
})
function host(os='android') {
  const handlers={Found:new Set(),Lost:new Set(),DiscoveryStop:new Set()}, starts=[], stops=[]
  const wx={ getDeviceInfo:()=>({platform:os}), startLocalServiceDiscovery(opts){starts.push(opts)},
    stopLocalServiceDiscovery(opts){stops.push(opts);opts.complete()} }
  for(const [name,set] of Object.entries(handlers)){
    wx['onLocalService'+name]=cb=>set.add(cb)
    wx['offLocalService'+name]=cb=>{ assert.equal(typeof cb,'function');set.delete(cb) }
  }
  globalThis.wx=wx
  return {wx,handlers,starts,stops,fire:(event,row)=>{for(const callback of Array.from(handlers[event]))callback(row)}}
}
function item(name, type=service){return {serviceName:name,serviceType:type,ip:'192.168.1.23',port:3000}}
test('公开单例随实际平台及微信宿主初始化、替换而刷新；只取消旧宿主自己的工作',async()=>{
  const direct=(await import('sindremobile/connect')).nearby
  const unavailable=platform=>({platform,mode:'unsupported',discover:false,pair:false,manualAddress:false,advertise:false})
  const discovery={platform:'weapp',mode:'platform_discovery',discover:true,pair:false,manualAddress:false,advertise:false}
  delete process.env.TARO_ENV;delete globalThis.wx
  assert.deepEqual(direct.getCapabilities(),unavailable('unknown'))
  process.env.TARO_ENV='weapp'
  assert.deepEqual(direct.getCapabilities(),unavailable('weapp'))
  const old=host()
  assert.deepEqual(direct.getCapabilities(),discovery);assert.equal(old.starts.length,0)
  const scanning=direct.scan({windowMs:500,timeoutMs:1000});await tick()
  assert.equal(old.starts.length,1);old.starts[0].success()
  const late=[...old.handlers.Found][0]
  old.fire('Found',item('旧设备'))
  const unsupported=host('ios')
  assert.deepEqual(direct.getCapabilities(),unavailable('weapp'))
  assert.equal((await scanning).reason,'cancelled')
  assert.equal(old.stops.length,1);assert.equal(old.handlers.Found.size+old.handlers.Lost.size+old.handlers.DiscoveryStop.size,0)
  assert.equal(unsupported.starts.length+unsupported.stops.length,0)
  const current=host()
  assert.deepEqual(direct.getCapabilities(),discovery);assert.equal(current.starts.length,0)
  const next=direct.scan();await tick();assert.equal(current.starts.length,1);current.starts[0].success()
  late(item('迟到旧设备'));current.fire('Found',item('新设备'));current.fire('DiscoveryStop')
  assert.deepEqual((await next).value.peers,[{id:'wx-1-1',label:'新设备',identity:'unverified'}])
  assert.equal(current.stops.length,0)
  process.env.TARO_ENV='h5';assert.deepEqual(direct.getCapabilities(),unavailable('h5'))
  delete process.env.TARO_ENV;delete globalThis.wx
  assert.deepEqual(direct.getCapabilities(),unavailable('unknown'))
})
test('包公开入口在 Android 微信只公布发现，不在初始化/查能力时浏览或隐式配对', async()=>{
  const h=host()
  // 真实应用通常直接使用首次加载时导出的单例；用独立导入模拟该生命周期。
  const direct=(await import('sindremobile/connect')).nearby
  assert.deepEqual(direct.getCapabilities(),{platform:'weapp',mode:'platform_discovery',discover:true,pair:false,manualAddress:false, advertise:false})
  assert.equal(h.starts.length,0)
  assert.equal((await direct.pair('wx-1-1',{confirm:()=>assert.fail()})).reason,'unsupported')
  assert.equal((await direct.pairAddress('192.168.1.23:3000',{confirm:()=>assert.fail()})).reason,'unsupported')
  assert.equal(h.starts.length,0)
})
test('只取指定服务，去重复/离开，不返回 IP，定时正常结束只撤自己的监听',async()=>{
  const h=host(), permanent=()=>{}
  h.handlers.Found.add(permanent)
  const client=createNearby()
  const scan=client.scan({windowMs:20,timeoutMs:500});await tick()
  assert.equal(h.starts.length,1);assert.equal(h.starts[0].serviceType,service)
  h.fire('Found',item('foreign before success'));h.starts[0].success()
  h.fire('Found',item('Other','_http._tcp.'));h.fire('Found',item(''));h.fire('Found',item('A'.repeat(300)))
  h.fire('Found',item('设备 A','_SINDREMOBILE._TCP'))
  h.fire('Found',item('设备 A'));h.fire('Found',item('已离开'));h.fire('Lost',item('已离开'))
  const result=await scan
  assert.deepEqual(result,{ok:true,value:{mode:'platform_discovery',peers:[{id:'wx-1-1',label:'设备 A',identity:'unverified'}]}})
  assert.equal(h.stops.length,1);assert.deepEqual([...h.handlers.Found],[permanent])
  assert.equal(h.handlers.Lost.size+h.handlers.DiscoveryStop.size,0)
  assert.ok(!JSON.stringify(result).includes('192.168.1.23'))
})
test('收取上限和系统正常停止；新一轮标识不是持久设备身份',async()=>{
  const h=host(),client=createNearby()
  const run=async()=>{
    const result=client.scan();await tick();h.starts.at(-1).success()
    for(let i=0;i<80;i++)h.fire('Found',item('Device'+i))
    h.fire('DiscoveryStop');return (await result).value.peers
  }
  const a=await run(),b=await run();assert.equal(a.length,32);assert.equal(b.length,32)
  assert.equal(a[0].identity,'unverified');assert.notEqual(a[0].id,b[0].id);assert.equal(h.stops.length,0)
})
test('拒绝权限和微信正被其他页面占用时不会发 stop；保留原生问题分类',async()=>{
  const h=host(),client=createNearby()
  for(const [msg,reason] of [['startLocalServiceDiscovery:fail auth deny','permission_denied'],['scan task already exist','unavailable'],['private failure','execution_failed']]){
    const scan=client.scan();await tick();h.starts.at(-1).fail({errMsg:msg})
    const result=await scan;assert.equal(result.reason,reason);assert.ok(!result.message.includes('private'))
    assert.equal(h.stops.length,0);assert.equal(h.handlers.DiscoveryStop.size,0)
  }
})
test('启动前取消仍会在迟到 success 时停止自己的请求；其间其他实例不会误启动',async()=>{
  const h=host(),first=createNearby(),second=createNearby()
  const p=first.scan();await tick();first.clear();assert.equal((await p).reason,'cancelled')
  assert.equal((await second.scan()).reason,'unavailable');assert.equal(h.starts.length,1);assert.equal(h.stops.length,0)
  h.starts[0].success();assert.equal(h.stops.length,1)
  const next=second.scan();await tick();h.starts[1].success()
  h.starts[0].success();assert.equal(h.stops.length,1)
  h.fire('DiscoveryStop');assert.equal((await next).ok,true)
})
test('取消已运行的发现后，迟到发现不发布；可以再次使用，其他实例不受旧事件影响',async()=>{
  const h=host(),client=createNearby(),abort=new AbortController()
  const scan=client.scan({signal:abort.signal});await tick();h.starts[0].success()
  const oldCallback=[...h.handlers.Found][0];h.fire('Found',item('旧结果'))
  abort.abort();assert.equal((await scan).reason,'cancelled');assert.equal(h.stops.length,1)
  const next=client.scan();await tick();h.starts[1].success();oldCallback(item('已脱离'));h.fire('DiscoveryStop')
  assert.deepEqual((await next).value.peers,[])
})
test('未确认开始即超过总时限不冒充成功；迟到失败不会停止别人的任务',async()=>{
  const h=host(),first=createNearby()
  const result=await first.scan({timeoutMs:15})
  assert.equal(result.reason,'unavailable');h.starts[0].fail({errMsg:'scan task already exist'});assert.equal(h.stops.length,0)
})
test('iOS 微信/开发者工具、缺失接口或其他端均不假报发现',async()=>{
  for(const platform of ['ios','devtools','unknown']){
    const h=host(platform);assert.equal(createNearby().getCapabilities().discover,false);assert.equal(h.starts.length,0)
  }
  let h=host();delete h.wx.offLocalServiceFound
  assert.equal(createNearby().getCapabilities().discover,false)
  h=host()
  for(const platform of ['ios','android','h5']) assert.equal(createNearby({platform}).getCapabilities().discover,false)
  assert.equal(h.starts.length,0)
})
test('无效采样配置不触发系统接口，发现驱动不能越权提供配对',async()=>{
  const h=host(),client=createNearby()
  for(const windowMs of [0,1.5,5000,25001]){
    assert.equal((await client.scan({windowMs})).reason,'execution_failed')
  }
  assert.equal(h.starts.length,0)
  const limited=createNearby({driver:{mode:'platform_discovery',pair(){assert.fail('不得执行配对')}}})
  assert.equal(limited.getCapabilities().pair,false)
  assert.equal((await limited.pair('foo',{confirm:()=>true})).reason,'unsupported')
})

test('没有 DOM AbortController 的微信 JSCore 仍支持发现和 clear，不写全局 polyfill',async()=>{
  const original=globalThis.AbortController
  try{
    globalThis.AbortController=undefined
    const h=host(),client=createNearby()
    assert.equal(client.getCapabilities().discover,true)
    const first=client.scan();await tick();h.starts[0].success();h.fire('Found',item('设备'));h.fire('DiscoveryStop')
    assert.equal((await first).value.peers.length,1)
    const second=client.scan();await tick();h.starts[1].success();client.clear()
    assert.equal((await second).reason,'cancelled');assert.equal(h.stops.length,1)
    assert.equal(globalThis.AbortController,undefined)
  }finally{globalThis.AbortController=original}
})
