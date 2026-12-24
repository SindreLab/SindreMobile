import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { configureNativeNearby, createNearby, nearby } from '../src/connect/index.ts'
import { readFileSync } from 'node:fs'

// Bun 与 Node 单文件均执行这些断言；宿主模块的注册不能泄漏给下一测试文件。
afterEach(()=>{nearby.clear();configureNativeNearby(undefined)})
const tick=()=>new Promise(r=>setImmediate(r))
const pending=()=>{let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j});return{promise,resolve,reject}}
function fake(platform='android') {
  const logs=[],outside=new Set(),devices=[]
  let active=true
  const env={auth:async()=>'granted',publish:async opts=>({name:opts.name+' (2)'}),withdraw:async()=>null}
  const host={platform,available:()=>true,foreground:()=>active,onBackground(fn){outside.add(fn);return()=>outside.delete(fn)},
    create(){const events=new Map()
      const api={ emit:(k,v)=>{for(const cb of events.get(k)??[])cb(v)},
        subscribe(k,v){const set=events.get(k)??new Set();events.set(k,set);set.add(v);return()=>set.delete(v)},
        checkLocalNetworkAccess(opts){logs.push(['permit',opts]);return env.auth(opts)},
        scan(opts){logs.push(['scan',opts]);api.emit('start')},stop(){logs.push(['stop'])},
        publishService(opts){logs.push(['publish',opts]);return env.publish(opts)},
        unpublishService(name){logs.push(['withdraw',name]);return env.withdraw(name)},
        removeDeviceListeners(){logs.push(['remove']);events.clear()},
      };devices.push(api);return api},
  }
  configureNativeNearby(host)
  return {logs,env,devices,host,outside,background(){active=false;for(const f of [...outside])f()}}
}

test('注册模板或查询能力不启动 mDNS；只查本类型、不公开地址',async()=>{
  const f=fake()
  assert.equal(nearby.getCapabilities().advertise,true)
  assert.equal(nearby.getCapabilities().pair,false)
  assert.equal(f.logs.length,0)
  const result=nearby.scan({windowMs:30,timeoutMs:500});await tick()
  assert.deepEqual(f.logs.find(v=>v[0]==='scan')[1],{type:'sindremobile',protocol:'tcp',domain:'local.'})
  const z=f.devices[0]
  z.emit('found','A');z.emit('found','A');z.emit('found','B');z.emit('remove','B')
  z.emit('resolved',{name:'A',addresses:['192.168.1.9'],txt:{other:'not returned'}})
  const scan=await result
  assert.equal(scan.ok,true);assert.deepEqual(scan.value.peers.map(x=>[x.label,x.identity]),[['A','unverified']])
  assert.ok(!JSON.stringify(scan).includes('192.168'))
  assert.equal(f.logs.filter(x=>x[0]==='stop').length,1);assert.equal(f.outside.size,0)
})

test('权限拒绝、权限未知和后台取消不能启动发现',async()=>{
  for(const p of ['denied','unknown']){
    const f=fake('ios');f.env.auth=async()=>p
    assert.equal((await nearby.scan()).reason,p==='denied'?'permission_denied':'unavailable')
    assert.ok(!f.logs.find(x=>x[0]==='scan'))
  }
  const f=fake(),hold=pending();f.env.auth=()=>hold.promise
  const job=nearby.scan();await tick();f.background();hold.resolve('granted')
  assert.equal((await job).reason,'cancelled');await tick()
  assert.ok(!f.logs.find(x=>x[0]==='scan'));assert.equal(f.outside.size,0)
})

test('退后台撤销系统实际分配名而非请求名，重复 stop 不重复撤销',async()=>{
  const f=fake('ios'),c=createNearby()
  const out=await c.advertise(58231,{label:'工作台'})
  assert.ok(out.ok);assert.equal(out.value.label,'工作台 (2)')
  assert.equal((await c.advertise(58232)).reason,'unavailable')
  const opts=f.logs.find(x=>x[0]==='publish')[1]
  assert.deepEqual(opts,{type:'sindremobile',protocol:'tcp',domain:'local.',name:'工作台',port:58231})
  f.background()
  const [a,b]=await Promise.all([out.value.closed,out.value.stop()])
  assert.ok(a.ok&&b.ok);assert.deepEqual(f.logs.filter(v=>v[0]==='withdraw'),[['withdraw','工作台 (2)']])
})

test('公布超时后不丢失迟到的系统回执，不阻止 ACK 后撤销',async()=>{
  const f=fake(),hold=pending();f.env.publish=()=>hold.promise
  const c=createNearby(),open=c.advertise(4210,{label:'X',timeoutMs:15})
  assert.equal((await open).reason,'unavailable')
  assert.equal((await createNearby().advertise(4211)).reason,'unavailable')
  hold.resolve({name:'X (3)'});await tick();await tick()
  assert.deepEqual(f.logs.filter(x=>x[0]==='withdraw'),[['withdraw','X (3)']])
})

test('创建后未公布、无效输入和宿主缺失均不触网；有效公布自动到期',async()=>{
  const f=fake(),c=createNearby()
  for(const [port,label] of [[0,'A'],[32,'超'.repeat(24)],[32,'a\u202eb']])
    assert.equal((await c.advertise(port,{label})).reason,'execution_failed')
  assert.equal(f.logs.length,0)
  const a=await c.advertise(5321,{durationMs:15});assert.ok(a.ok)
  assert.ok((await a.value.closed).ok)
  const w=createNearby({platform:'weapp'});assert.equal((await w.advertise(1234)).reason,'unsupported')
})

test('外部取消、手动清除、撤销失败后重试仅操作自己持有的服务',async()=>{
  const f=fake(),c=createNearby(),ctrl=new AbortController(),hold=pending()
  f.env.auth=()=>hold.promise
  const p=c.advertise(5000,{signal:ctrl.signal});await tick();ctrl.abort()
  assert.equal((await p).reason,'cancelled');hold.resolve('granted');await tick()
  assert.ok(!f.logs.find(x=>x[0]==='publish'))
  f.env.auth=async()=>'granted';const v=await c.advertise(5000)
  f.env.withdraw=async()=>{throw new Error('OS unavailable')}
  c.clear();assert.equal((await v.value.closed).reason,'unavailable')
  assert.equal((await createNearby().advertise(5555)).reason,'unavailable')
  f.env.withdraw=async()=>null;assert.ok((await v.value.stop()).ok)
  const again=await c.advertise(5001);assert.ok(again.ok);await again.value.stop()
})

test('原生许可及依赖只出现在 Expo 宿主，没有微信或 H5 原生静态依赖',()=>{
  const get=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'))
  const app=get('../templates/expo/app.json').expo
  assert.deepEqual(app.ios.infoPlist.NSBonjourServices,['_sindremobile._tcp'])
  assert.ok(app.android.permissions.includes('android.permission.ACCESS_LOCAL_NETWORK'))
  assert.equal(get('../templates/expo/package.json').dependencies['react-native-zeroconf'],'0.17.7')
  assert.equal(get('../package.json').dependencies['react-native-zeroconf'],undefined)
})
