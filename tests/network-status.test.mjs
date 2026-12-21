import assert from 'node:assert/strict'
import test from 'node:test'
import { network } from '../src/network/status.ts'

/** 模拟只覆盖平台合同，不冒充真实微信或无线设备。 */
async function inRuntime(platform, key, value, call) {
  const old = Object.getOwnPropertyDescriptor(globalThis,key), env = process.env.TARO_ENV
  process.env.TARO_ENV = platform
  Object.defineProperty(globalThis,key,{configurable:true,value})
  try { return await call() } finally {
    if (old) Object.defineProperty(globalThis,key,old); else delete globalThis[key]
    if (env === undefined) delete process.env.TARO_ENV; else process.env.TARO_ENV = env
  }
}
const h5 = value => inRuntime('h5','navigator',value,() => network.getStatus())
const weapp = value => inRuntime('weapp','wx',value,() => network.getStatus())
test('H5 只取一次本地 online 属性，不读连接详情或其他字段',async () => {
  for (const online of [true,false]) {
    let reads = 0
    const nav = Object.defineProperty({},'onLine',{ get(){reads++; return online} })
    const result = await h5(new Proxy(nav,{get(target,key){assert.equal(key,'onLine');return target[key]}}))
    assert.deepEqual(result,{ok:true,value:online ? 'online' : 'offline'}); assert.equal(reads,1)
  }
})
test('H5 不可用、畸形值、拒绝读、普通异常均不伪装成 offline',async () => {
  for (const [nav,reason] of [[{},'unsupported'],[undefined,'unsupported'],[{onLine:null},'unavailable'],
    [{get onLine(){throw Object.assign(new Error(),{name:'SecurityError'})}},'permission_denied'],
    [{get onLine(){throw Error('detail')}},'execution_failed']]) assert.equal((await h5(nav)).reason,reason)
})
test('微信已知连接/断开/未知严格区分，不返回标识或原始信息',async () => {
  for (const [type,expected] of [['wifi','online'],['2g','online'],['3g','online'],['4g','online'],['5g','online'],['none','offline'],['unknown','unknown'],['future-network','unknown']]) {
    const result = await weapp({getNetworkType({success}){success({networkType:type, get signalStrength(){throw Error('禁止读取')},get ssid(){throw Error('禁止读取')}})}})
    assert.deepEqual(result,{ok:true,value:expected})
  }
})
test('微信能力缺失、拒绝、异常与畸形回复可区分',async () => {
  for (const [source,reason] of [[undefined,'unsupported'],[{},'unsupported'],
    [{getNetworkType({fail}){fail({errMsg:'getNetworkType:fail auth deny'})}},'permission_denied'],
    [{getNetworkType({fail}){fail({errMsg:'native unavailable detail'})}},'execution_failed'],
    [{getNetworkType(){throw Error('raw private detail')}},'execution_failed'],
    [{getNetworkType({success}){success({})}},'execution_failed']]) {
    const r=await weapp(source); assert.equal(r.ok,false); assert.equal(r.reason,reason)
    assert.doesNotMatch(r.message,/private|native unavailable/)
  }
})
test('微信回调竞态只采纳首次结果，超时与迟到回调不伪造成功',async () => {
  assert.deepEqual(await weapp({getNetworkType({success,fail}){success({networkType:'wifi'});fail({});success({networkType:'none'})}}),{ok:true,value:'online'})
  let resume
  const timeout=await weapp({getNetworkType({success}){resume=success}})
  assert.equal(timeout.ok,false);assert.equal(timeout.reason,'unavailable')
  resume({networkType:'wifi'});assert.equal(timeout.ok,false)
})
test('没有适配的宿主不触发 wx，不误认为已支持原生手机',async () => {
  let count=0;const r=await inRuntime('rn','wx',{getNetworkType(){count++}},() => network.getStatus())
  assert.equal(r.ok,false);assert.equal(r.reason,'unsupported');assert.equal(count,0)
})
