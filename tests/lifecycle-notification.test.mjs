import assert from 'node:assert/strict'
import test from 'node:test'
import { lifecycle } from 'sindremobile/app/lifecycle'
import { notification, setExpoNotificationHost } from 'sindremobile/system/notification'
import { fromNativeAppState } from '../src/app/lifecycle/observe.ts'

function replaceGlobal(t, name, value) {
  const old = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value })
  t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name])
}
function fakeWX(t) {
  const show = new Set(), hide = new Set()
  const host = {
    onAppShow: fn => show.add(fn), offAppShow: fn => show.delete(fn),
    onAppHide: fn => hide.add(fn), offAppHide: fn => hide.delete(fn),
  }
  replaceGlobal(t, 'wx', host)
  return { host, show, hide }
}
function web(t, { permission = 'granted', activeWorker = false, constructorError, workerError } = {}) {
  const calls = []
  class FakeNotification {
    static permission = permission
    static requestPermission() { throw Error('must never request permission') }
    constructor(text, options) { calls.push(['desktop', text, options]); if (constructorError) throw constructorError }
  }
  const sw = { getRegistration: async () => {
    calls.push(['read registration'])
    return activeWorker ? { active: {}, async showNotification(text, options) {
      calls.push(['worker', text, options]); if (workerError) throw workerError
    } } : undefined
  } }
  replaceGlobal(t, 'window', { isSecureContext:true })
  replaceGlobal(t, 'document', {})
  replaceGlobal(t, 'Notification', FakeNotification)
  replaceGlobal(t, 'navigator', { serviceWorker:sw })
  return { calls, FakeNotification }
}
test('未接入宿主：不把 SSR/Node 当作前台，不调系统 API', async () => {
  assert.equal(lifecycle.getState().reason,'unsupported')
  assert.equal(lifecycle.onChange(()=>{}).reason,'unsupported')
  assert.equal((await notification.show('测试')).reason,'unsupported')
})
test('H5 只跟踪可见性，忽略焦点、重复事件，abort 后不再回调', t => {
  const doc=new EventTarget(); doc.visibilityState='visible'; replaceGlobal(t,'document',doc)
  const seen=[], abort=new AbortController()
  assert.equal(lifecycle.getState().value,'foreground')
  const r=lifecycle.onChange(event=>seen.push(event), {signal:abort.signal}); assert.ok(r.ok)
  doc.dispatchEvent(new Event('blur'))
  doc.visibilityState='hidden'; doc.dispatchEvent(new Event('visibilitychange')); doc.dispatchEvent(new Event('visibilitychange'))
  doc.visibilityState='visible'; doc.dispatchEvent(new Event('visibilitychange'))
  abort.abort(); r.value(); r.value()
  doc.visibilityState='hidden'; doc.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual(seen,[
    {previous:'foreground',state:'background',resumed:false},
    {previous:'background',state:'foreground',resumed:true},
  ])
  assert.equal(lifecycle.onChange(()=>{}, {signal:abort.signal}).reason,'cancelled')
})
test('微信只订阅应用 show/hide；初次 show 非恢复；只解绑本订阅', t => {
  const {show,hide}=fakeWX(t); const events=[],other=[]
  const a=lifecycle.onChange(e=>events.push(e)), b=lifecycle.onChange(e=>other.push(e))
  assert.equal(lifecycle.getState().value,'unknown')
  for(const fn of show)fn(); for(const fn of hide)fn(); for(const fn of show)fn()
  assert.equal(lifecycle.getState().value,'foreground')
  assert.deepEqual(events.map(v=>[v.state,v.resumed]),[['foreground',false],['background',false],['foreground',true]])
  a.value(); a.value(); assert.deepEqual([show.size,hide.size],[1,1])
  for(const fn of hide)fn(); assert.equal(other.length,4); assert.equal(events.length,3)
  b.value(); assert.deepEqual([show.size,hide.size],[0,0]); assert.equal(lifecycle.getState().value,'unknown')
})
test('微信注册半途失败原样回收先注册的监听，旧宿主缺少 off 明确降级', t => {
  const {host,show}=fakeWX(t);host.onAppHide=()=>{throw Error('synthetic')}
  assert.equal(lifecycle.onChange(()=>{}).reason,'execution_failed'); assert.equal(show.size,0)
  delete host.offAppHide
  assert.equal(lifecycle.onChange(()=>{}).reason,'unsupported'); assert.equal(show.size,0)
})
test('RN AppState 契约：inactive 不是后台；经过后台的恢复只触发一次', () => {
  let change, removals=0
  const app=fromNativeAppState({currentState:null, addEventListener(type,fn){
    assert.equal(type,'change');change=fn;return { remove(){removals++} }
  }})
  assert.equal(app.getState().value,'unknown')
  const events=[]; const r=app.onChange(e=>events.push(e))
  for(const state of ['active','inactive','active','background','inactive','active','active','extension'])change(state)
  assert.deepEqual(events.map(e=>e.resumed),[false,false,false,false,false,true])
  r.value(); r.value(); change('background'); assert.equal(removals,1); assert.equal(events.length,6)
})
test('微信不冒充本地通知，不请求订阅消息', async t => {
  const {host}=fakeWX(t);let asked=0;host.requestSubscribeMessage=()=>{asked++}
  assert.equal((await notification.show('测试')).reason,'unsupported');assert.equal(asked,0)
})
test('浏览器授权未决、拒绝与撤销时不弹窗、不发通知', async t => {
  const {calls,FakeNotification}=web(t,{permission:'default'})
  assert.equal((await notification.show('测试')).reason,'unavailable')
  FakeNotification.permission='denied'; assert.equal((await notification.show('测试')).reason,'permission_denied')
  assert.deepEqual(calls,[])
  FakeNotification.permission='granted'; assert.ok((await notification.show('测试')).ok)
  FakeNotification.permission='denied';assert.equal((await notification.show('测试')).reason,'permission_denied')
  assert.deepEqual(calls.map(a=>a[0]),['read registration','desktop'])
})
test('浏览器复用已注册活动 worker；无重复桌面通知', async t => {
  const {calls}=web(t,{activeWorker:true})
  assert.ok((await notification.show('合成示例',{body:'完成'})).ok)
  assert.deepEqual(calls,[['read registration'],['worker','合成示例',{body:'完成'}]])
})
test('worker 异步拒绝不改走桌面再次发送', async t => {
  const {calls}=web(t,{activeWorker:true,workerError:new DOMException('mock','NotAllowedError')})
  assert.equal((await notification.show('测试')).reason,'permission_denied')
  assert.deepEqual(calls.map(a=>a[0]),['read registration','worker'])
})
test('仅支持活动 worker 的浏览器在无 worker 时明确告知能力不可用', async t => {
  web(t,{constructorError:new TypeError('fixture requires service worker')})
  assert.equal((await notification.show('测试')).reason,'unavailable')
})
test('Expo 仅提交显式本地通知：前序权限检查、渠道与撤销，绝不请求推送 token', async t => {
  const sent=[]; let permission={granted:false,status:'undetermined'}
  const api={getPermissionsAsync:async()=>permission,
    scheduleNotificationAsync:async request=>{sent.push(request);return 'fixture-local-id'}}
  setExpoNotificationHost(api,{channelId:'qa-local'});t.after(()=>setExpoNotificationHost(undefined))
  assert.equal((await notification.show('测试')).reason,'unavailable'); assert.equal(sent.length,0)
  permission={granted:true,status:'granted'}
  assert.ok((await notification.show('测试',{body:'正文'})).ok)
  assert.deepEqual(sent,[{content:{title:'测试',body:'正文'},trigger:{channelId:'qa-local'}}])
  permission={granted:false,status:'denied'}
  assert.equal((await notification.show('测试')).reason,'permission_denied'); assert.equal(sent.length,1)
  setExpoNotificationHost(api); permission={granted:true,status:'granted'}
  assert.ok((await notification.show('合成')).ok);assert.equal(sent[1].trigger,null)
})
test('非法参数、失败或空标识不能伪装为系统已接收，日志不含用户文本或后端原始错误', async t => {
  const original=console.warn, warnings=[]; console.warn=(...args)=>warnings.push(args)
  t.after(()=>{console.warn=original;setExpoNotificationHost(undefined)})
  let requests=0
  setExpoNotificationHost({getPermissionsAsync:async()=>({granted:true,status:'granted'}),
    scheduleNotificationAsync:async()=>{requests++;if(requests===1) return '';throw Error('private-native-error')}})
  assert.equal((await notification.show('   ')).reason,'execution_failed'); assert.equal(requests,0)
  assert.equal((await notification.show('private-title')).reason,'execution_failed')
  assert.equal((await notification.show('private-body')).reason,'execution_failed')
  assert.doesNotMatch(JSON.stringify(warnings),/private/)
})

test('绑定期间立即 abort 保持 cancelled，释放已安装的原生监听', t => {
  const abort = new AbortController()
  const { host, show, hide } = fakeWX(t)
  host.onAppHide = fn => { hide.add(fn); abort.abort() }
  assert.equal(lifecycle.onChange(() => {}, { signal: abort.signal }).reason, 'cancelled')
  assert.deepEqual([show.size, hide.size], [0, 0])
  assert.equal(lifecycle.getState().value, 'unknown')
  return notification.show('测试', null).then(r => assert.equal(r.reason, 'execution_failed'))
})

test('iOS 安静/临时授权可提交，任一明确拒绝都不能发送', async t => {
  let permission, sends = 0
  setExpoNotificationHost({getPermissionsAsync: async () => permission,
    scheduleNotificationAsync: async () => { sends++; return 'local-fixture' }})
  t.after(() => setExpoNotificationHost(undefined))
  for (const status of [3, 4]) {
    permission = {granted: false, status: 'undetermined', ios: {status}}
    assert.ok((await notification.show('测试')).ok)
  }
  for (const denied of [{granted: true, status: 'granted', ios: {status: 1}},
    {granted: false, status: 'denied', ios: {status: 3}}]) {
    permission = denied
    assert.equal((await notification.show('测试')).reason, 'permission_denied')
  }
  assert.equal(sends, 2)
})
