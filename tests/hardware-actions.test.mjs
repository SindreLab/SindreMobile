import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { bluetooth } from 'sindremobile/hardware/bluetooth'
import { biometric } from 'sindremobile/hardware/biometric'
import { nfc } from 'sindremobile/hardware/nfc'

const tick=()=>new Promise(yes=>setImmediate(yes)), ok=(value={})=>o=>o.success(value)
async function usingWx(runtime, run, platform='weapp') {
  const old=process.env.TARO_ENV, saved=Object.getOwnPropertyDescriptor(globalThis,'wx')
  process.env.TARO_ENV=platform; Object.defineProperty(globalThis,'wx',{configurable:true,value:runtime})
  try { await run() } finally {
    if(old===undefined) delete process.env.TARO_ENV; else process.env.TARO_ENV=old
    if(saved)Object.defineProperty(globalThis,'wx',saved);else delete globalThis.wx
  }
}
test('非微信即使存在 wx 仍不会访问宿主；不借 WebAuthn 或连接回应伪造结果',async()=>{
  let calls=0;const runtime=new Proxy({}, {get(){calls++;throw Error('unexpected')}})
  await usingWx(runtime,async()=>{
    for(const res of [await nfc.read(),await biometric.verify(),await bluetooth.pair('device')]) assert.equal(res.reason,'unsupported')
    assert.equal(calls,0)
  },'h5')
})
function makePair(verified) {
  const calls=[],listeners={};
  return {calls,listeners,getDeviceInfo:()=>({platform:'android'}),getBluetoothAdapterState:ok({available:true}),
    onAppHide:fn=>listeners.hide=fn,offAppHide:fn=>{assert.equal(fn,listeners.hide);delete listeners.hide},
    onAppShow:fn=>listeners.show=fn,offAppShow:fn=>{assert.equal(fn,listeners.show);delete listeners.show},
    openSystemBluetoothSetting:o=>{calls.push('settings');o.success({})},
    isBluetoothDevicePaired:o=>{calls.push(o.deviceId);verified?o.success({errMsg:'isBluetoothDevicePaired:ok'}):o.fail({errCode:10008})},
    createBLEConnection:()=>assert.fail('GATT is not a bond'),makeBluetoothPair:()=>assert.fail('SDK must not send a PIN')}
}
test('Android 微信系统设置单独打开不是成功；回前台后必须回读同一目标，失败不报已配对',async()=>{
  for(const verified of [true,false]) {
    const wx=makePair(verified)
    await usingWx(wx,async()=>{
      const res=bluetooth.pair('chosen',{timeoutMs:500}); await tick(); assert.deepEqual(wx.calls,['settings'])
      wx.listeners.show();await tick();assert.deepEqual(wx.calls,['settings'])
      wx.listeners.hide();wx.listeners.show()
      assert.equal((await res).ok,verified);assert.deepEqual(wx.calls,['settings','chosen']);assert.deepEqual(wx.listeners,{})
    })
  }
})
test('微信 iOS 不打开配对页面；超时/主动取消均移除自身监听',async()=>{
  const wx=makePair(true)
  await usingWx({...wx,getDeviceInfo:()=>({platform:'ios'})},async()=>assert.equal((await bluetooth.pair('chosen')).reason,'unsupported'))
  await usingWx(wx,async()=>{
    const c=new AbortController();const p=bluetooth.pair('chosen',{signal:c.signal});await tick();c.abort()
    assert.equal((await p).reason,'cancelled');assert.deepEqual(wx.listeners,{})
    assert.equal((await bluetooth.pair('chosen',{timeoutMs:20})).reason,'unavailable');assert.deepEqual(wx.listeners,{})
    assert.deepEqual(wx.calls,['settings','settings'])
  })
})
function mockNfc(late=false) {
  const s={starts:0,stops:0},adapter={onDiscovered:f=>s.f=f,offDiscovered:f=>{assert.equal(s.f,f);delete s.f},
    startDiscovery:o=>{s.starts++;s.begin=o;if(!late)o.success({})},
    stopDiscovery:o=>{s.stops++;o.success({})}}
  const wx={getNFCAdapter:()=>adapter,onAppHide:f=>s.hide=f,offAppHide:f=>{assert.equal(s.hide,f);delete s.hide}}
  return {s,wx,adapter}
}
test('微信单次读取只返回 NDEF 副本，没有卡号、不写标签；支持消息包装与裸记录',async()=>{
  const {wx,s}=mockNfc();await usingWx(wx,async()=>{
    for(const wrap of [true,false]){
      const payload=new Uint8Array([2,101,110,72,105]),raw={type:Uint8Array.of(84).buffer,payload:payload.buffer}
      const p=nfc.read();await tick();assert.equal((await nfc.read()).reason,'unavailable')
      s.f({id:'SERIAL-NEVER-EXPORT',messages:wrap?[{records:[raw]}]:[raw]})
      const r=await p;payload.fill(0);assert.deepEqual(r,{ok:true,value:[{type:Uint8Array.of(84),payload:Uint8Array.of(2,101,110,72,105)}]})
      assert.equal(s.f,undefined);assert.equal(s.hide,undefined)
    }
    assert.equal(s.stops,2)
  })
})
test('微信退出前台时取消，未取得 start 所有权前不误停；迟到成功只清理旧扫描',async()=>{
  const {wx,s}=mockNfc(true);await usingWx(wx,async()=>{
    const p=nfc.read();await tick();s.hide();assert.equal((await p).reason,'cancelled')
    assert.equal(s.stops,0);assert.equal((await nfc.read()).reason,'unavailable')
    s.begin.success({});await tick();assert.equal(s.stops,1)
    const second=nfc.read({timeoutMs:15});await tick();s.begin.success({});assert.equal((await second).reason,'unavailable');assert.equal(s.stops,2)
  })
})
test('微信扫描被其它所有者占用时不执行 stop；无 NDEF、越界与空载荷分别处理',async()=>{
  const {wx,s,adapter}=mockNfc(true)
  await usingWx(wx,async()=>{
    const first=nfc.read();await tick();s.begin.fail({errCode:13021});assert.equal((await first).ok,false);assert.equal(s.stops,0)
    await tick();adapter.startDiscovery=ok()
    for(const [messages,reason] of [[[],'unavailable'],[[{type:[84],payload:[-1]}],'execution_failed'],[[{type:[84],payload:[]}],undefined]]){
      const next=nfc.read();await tick();s.f({messages});const res=await next;assert.equal(res.reason,reason)
    }
  })
})
test('微信回收监听异常时仍清理已持有的扫描，后续调用不被旧会话锁死',async()=>{
  const {wx,s,adapter}=mockNfc(), normal=adapter.offDiscovered
  await usingWx(wx,async()=>{
    adapter.offDiscovered=fn=>{normal(fn);throw Error('listener cleanup')}
    const p=nfc.read();await tick();s.f({messages:[{type:[84],payload:[1]}]})
    assert.equal((await p).ok,false);assert.equal(s.stops,1);assert.equal(s.hide,undefined)
    adapter.offDiscovered=normal;const next=nfc.read();await tick();s.f({messages:[{type:[84],payload:[2]}]})
    assert.equal((await next).ok,true);assert.equal(s.stops,2)
  })
})
for(const os of ['android','ios']) test('真实 package 导出、受控原生驱动：'+os,()=>{
  const root=fileURLToPath(new URL('./fixtures/native-wireless/',import.meta.url))
  const p=spawnSync('node',['--conditions=react-native','--import',pathToFileURL(root+'hook.mjs').href,root+'hardware.mjs'],{env:{...process.env,FIXTURE_OS:os},encoding:'utf8',timeout:15000})
  assert.equal(p.status,0,p.stdout+p.stderr+' '+String(p.error??''))
})
