import assert from 'node:assert/strict'
import test from 'node:test'
import { storage, secureStorage, setNativeStorageHosts } from 'sindremobile/storage'
import { createNativeStores } from '../src/storage/core.ts'

const { storage: native, secureStorage: nativeSecure, setNativeStorageHosts: bind } =
  createNativeStores(() => 'ios')

function mock(t, name, value) {
  const old = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable:true, value })
  t.after(() => old ? Object.defineProperty(globalThis,name,old) : delete globalThis[name])
}
function browser(t, host) { mock(t,'document',{}); mock(t,'window',host) }
function port() {
  const rows = new Map([['app-owned','unchanged']])
  return {rows, getItem: key => rows.get(key) ?? null,
    setItem: (key,value) => { rows.set(key,value) }, removeItem: key => { rows.delete(key) }}
}
function weChat(t) {
  const rows = new Map()
  const api = {
    getStorage: ({ key, success, fail }) => rows.has(key) ? success({data:rows.get(key)}) : fail({errMsg:'getStorage:fail data not found'}),
    setStorage: ({key,data,success}) => { rows.set(key,data); success() },
    removeStorage: ({key,success,fail}) => rows.delete(key) ? success() : fail({errMsg:'removeStorage:fail data not found'}),
  }
  mock(t,'wx',api)
  return { rows,api }
}
function injectNative(t, setHosts = bind) {
  const basic = port(), secrets = port(), calls = []
  let available = true
  const keyValue = {
    async getItem(k) { return basic.getItem(k) },
    async setItem(k,v) { basic.setItem(k,v) },
    async removeItem(k) { basic.removeItem(k) },
  }
  const secureStore = {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 11,
    async isAvailableAsync() { return available },
    async getItemAsync(k,options) { calls.push(['get', k, options]); return secrets.getItem(k) },
    async setItemAsync(k,v,options) { calls.push(['set',k,options]); secrets.setItem(k,v) },
    async deleteItemAsync(k,options) { calls.push(['remove',k,options]); secrets.removeItem(k) },
  }
  assert.ok(setHosts({keyValue,secureStore}).ok)
  t.after(() => setHosts())
  return {basic, secrets, calls, keyValue, secureStore, stop:()=>{ available=false }}
}
async function loaded(store,key,value) { assert.deepEqual(await store.get(key), {ok:true,value}) }

test('SSR 不拿 Node 的 localStorage 当应用数据，默认安全存储也不可用', async t => {
  mock(t,'localStorage',{ getItem() { assert.fail('不访问 Node localStorage') } })
  assert.equal(await storage.isAvailable(),false); assert.equal(await secureStorage.isAvailable(),false)
  assert.equal((await storage.set('theme','light')).reason, 'unsupported')
  assert.equal((await secureStorage.get('session')).reason, 'unsupported')
})
test('H5 只操作自己的键，空串和 null 与未存放相区分，删除幂等', async t => {
  const local = port()
  browser(t,{ localStorage: local })
  assert.equal(await storage.isAvailable(),true)
  await loaded(storage,'theme',undefined)
  for (const value of ['',null,false,0,{x:['compact','中文',1]}]) {
    assert.ok((await storage.set('theme',value)).ok)
    await loaded(storage,'theme',value)
    assert.equal(local.rows.get('sindremobile.kv.theme'), JSON.stringify(value))
  }
  assert.ok((await storage.remove('theme')).ok)
  assert.ok((await storage.remove('theme')).ok)
  await loaded(storage,'theme',undefined)
  assert.deepEqual([...local.rows], [['app-owned','unchanged']])
})
test('H5 明确报告访问禁止、配额异常，而非写进内存假装持久化', async t => {
  const host = { get localStorage() { throw new DOMException('synthetic','SecurityError') } }
  browser(t,host)
  assert.equal(await storage.isAvailable(),false)
  assert.equal((await storage.get('theme')).reason,'permission_denied')
  Object.defineProperty(host,'localStorage',{value:{ ...port(), setItem() { throw new DOMException('synthetic','QuotaExceededError') } }})
  assert.equal((await storage.set('theme','dark')).reason, 'execution_failed')
  await loaded(storage,'theme',undefined)
})
test('不能悄悄把无效 JSON 写成 null 或空对象，也不覆盖上次值', async t => {
  const local = port()
  browser(t,{localStorage:local})
  assert.ok((await storage.set('config', {theme:'dark'})).ok)
  const cyclic = []; cyclic.push(cyclic)
  for (const bad of [undefined, {item:undefined}, {n:NaN}, Infinity, [Symbol()], 1n, new Map(), cyclic]) {
    assert.equal((await storage.set('config',bad)).reason, 'execution_failed')
    await loaded(storage,'config',{theme:'dark'})
  }
  assert.equal((await storage.set('  ',1)).reason,'execution_failed')
  assert.equal((await storage.get(42)).reason,'execution_failed')
  local.rows.set('sindremobile.kv.config','{ invalid client payload')
  assert.equal((await storage.get('config')).reason,'execution_failed')
})
test('微信应用走异步官方回调；正常缺项与底层异常分开', async t => {
  const {rows,api} = weChat(t)
  assert.equal(await storage.isAvailable(),true)
  await loaded(storage,'theme',undefined)
  assert.ok((await storage.set('theme',[1,2,3])).ok)
  assert.equal(rows.get('sindremobile.kv.theme'),'[1,2,3]')
  await loaded(storage,'theme',[1,2,3])
  assert.ok((await storage.remove('theme')).ok)
  assert.ok((await storage.remove('theme')).ok)
  api.getStorage = ({fail}) => fail({errMsg:'getStorage:fail storage system unavailable'})
  assert.equal((await storage.get('theme')).reason,'execution_failed')
})
test('微信宿主缺少必要方法时报告不支持', async t => {
  const {api} = weChat(t)
  delete api.removeStorage
  assert.equal(await storage.isAvailable(),false)
  assert.equal((await storage.set('theme','light')).reason,'unsupported')
})
test('H5 与微信：安全存储不降级明文，且不能用外部对象绑定原生接口', async t => {
  browser(t,{ get localStorage() { assert.fail('安全接口不能访问普通浏览器存储') } })
  const {api} = weChat(t)
  for (const method of Object.keys(api)) api[method] = () => assert.fail('安全接口不能访问普通微信存储')
  const fake = { get secureStore() { assert.fail('Web 与微信不达原生绑定') } }
  for (const ctx of ['wechat','web']) {
    if (ctx === 'web') delete globalThis.wx
    assert.equal(setNativeStorageHosts(fake).reason,'unsupported')
    assert.equal(await secureStorage.isAvailable(),false)
    assert.equal((await secureStorage.set('session','synthetic-only')).reason,'unsupported')
    assert.equal((await secureStorage.get('session')).reason,'unsupported')
    assert.equal((await secureStorage.remove('session')).reason,'unsupported')
  }
})
test('原生可分别按需启用，不默认引入依赖，也不为缺宿主降级', async t => {
  mock(t,'window',{ get localStorage() { assert.fail('原生不回退到浏览器存储') } })
  assert.equal(await native.isAvailable(),false)
  assert.equal(await nativeSecure.isAvailable(),false)
  assert.equal((await native.set('theme','dark')).reason,'unavailable')
  assert.equal((await nativeSecure.set('session','fixture-only')).reason,'unavailable')
  const {keyValue} = injectNative(t)
  bind({keyValue})
  assert.equal(await native.isAvailable(),true)
  assert.equal(await nativeSecure.isAvailable(),false)
})
test('原生普通 KV 和安全存储各走自己的宿主，使用同一安全参数', async t => {
  const {basic,secrets,calls} = injectNative(t)
  await loaded(native,'same',undefined)
  await loaded(nativeSecure,'same',undefined)
  assert.ok((await native.set('same',{theme:'dark'})).ok)
  assert.ok((await nativeSecure.set('same','synthetic-only')).ok)
  assert.equal(basic.rows.get('sindremobile.kv.same'),'{"theme":"dark"}')
  assert.equal(secrets.rows.get('sindremobile.secure.same'),'synthetic-only')
  assert.ok(![...basic.rows.values()].includes('synthetic-only'))
  await loaded(nativeSecure,'same','synthetic-only')
  assert.ok((await nativeSecure.remove('same')).ok)
  await loaded(nativeSecure,'same',undefined)
  await loaded(native,'same',{theme:'dark'})
  for (const [,key,options] of calls) {
    assert.equal(key,'sindremobile.secure.same')
    assert.deepEqual(options,{keychainAccessible:11})
  }
})
test('安全存储接受空字符串、拒绝不合法键和对象，未改写先前值', async t => {
  const {calls} = injectNative(t)
  assert.ok((await nativeSecure.set('session_1.last','')).ok)
  await loaded(nativeSecure,'session_1.last','')
  assert.equal((await nativeSecure.set('session_1.last',{x:1})).reason,'execution_failed')
  assert.equal((await nativeSecure.set('有空格 invalid','fixture')).reason,'execution_failed')
  await loaded(nativeSecure,'session_1.last','')
  assert.equal(calls.filter(x=>x[0]==='set').length,1)
})
test('原生安全宿主每次检查可用性；设备状态变化后不能继续提交', async t => {
  const {stop,calls} = injectNative(t)
  assert.equal(await nativeSecure.isAvailable(),true)
  stop()
  assert.equal(await nativeSecure.isAvailable(),false)
  assert.equal((await nativeSecure.set('entry','synthetic')).reason,'unavailable')
  assert.equal((await nativeSecure.get('entry')).reason,'unavailable')
  assert.equal((await nativeSecure.remove('entry')).reason,'unavailable')
  assert.deepEqual(calls,[])
})
test('原生缺少不跨设备的官方 Keychain 选项时拒绝，不默认为低保护模式', async t => {
  const {secureStore,calls} = injectNative(t)
  delete secureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY
  assert.equal(await nativeSecure.isAvailable(),false)
  assert.equal((await nativeSecure.set('entry','synthetic')).reason,'unavailable')
  assert.deepEqual(calls,[])
})
test('宿主失败的错误与日志不含键、存储值及原始错误', async t => {
  const {secureStore} = injectNative(t)
  secureStore.setItemAsync = async () => { throw new Error('sensitive-fixture-raw') }
  secureStore.deleteItemAsync = async () => { throw new DOMException('sensitive-fixture-raw','NotAllowedError') }
  const lines=[]
  const warn = console.warn
  console.warn = (...parts) => lines.push(parts.join(' '))
  t.after(()=>{ console.warn=warn })
  const result = await nativeSecure.set('synthetic-private-key','synthetic-private-value')
  assert.equal(result.reason,'execution_failed')
  assert.equal((await nativeSecure.remove('synthetic-private-key')).reason,'permission_denied')
  assert.doesNotMatch(JSON.stringify({lines,result}),/sensitive-fixture-raw|synthetic-private-(key|value)/)
})

test('Android 实际不导出 iOS Keychain 常量，仍走 SecureStore，不要求 iOS 属性', async t => {
  const android=createNativeStores(() => 'android')
  const {secureStore,calls}=injectNative(t, android.setNativeStorageHosts)
  delete secureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY
  assert.ok((await android.secureStorage.set('android-key','synthetic')).ok)
  await loaded(android.secureStorage,'android-key','synthetic')
  assert.ok((await android.secureStorage.remove('android-key')).ok)
  assert.deepEqual(calls.map(([, , option])=>option),[{}, {}, {}])
})
test('即使打包器选到 native 条件，非 Android/iOS 也不能启用安全存储', async () => {
  const web=createNativeStores(() => 'web')
  assert.equal(web.setNativeStorageHosts({
    get secureStore() { assert.fail('不能访问这个宿主') },
  }).reason,'unsupported')
  assert.equal(await web.secureStorage.isAvailable(),false)
  assert.equal((await web.secureStorage.set('key','fixture')).reason,'unsupported')
})
