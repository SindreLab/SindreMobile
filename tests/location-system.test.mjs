import test from 'node:test'
import assert from 'node:assert/strict'
import { location, setExpoLocationHost } from 'sindremobile/hardware/location'
import { clipboard, phone, share } from 'sindremobile/system/actions'
import { createLocation, expoPosition } from '../src/hardware/location/fix.ts'
import { nativeActions } from '../src/system/actions/core.ts'
import { location as nativeLocation } from '../src/hardware/location/index.native.ts'
import { clipboard as nativeClipboard, share as nativeShare, setNativeActionHosts } from '../src/system/actions/index.native.ts'

// 本文件不读设备、剪贴板、文件系统或网络。数字及字符串均为合成样本。
const coords = { latitude: 12.25, longitude: -45.75, accuracy: 20 }
const allowed = { granted: true, status: 'granted', canAskAgain: true }
const unknown = { granted: false, status: 'undetermined', canAskAgain: true }
const denied = { granted: false, status: 'denied', canAskAgain: false }
const unsupported = async result => assert.equal((await result).reason, 'unsupported')
const assertFail = async (result, reason) => { const r = await result; assert.equal(r.ok, false); assert.equal(r.reason, reason) }
const ok = async result => { const r = await result; assert.equal(r.ok, true, JSON.stringify(r)); return r.value }
const defer = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b }); return {promise,resolve,reject} }
async function fixture(env, globals, body) {
  const before = process.env.TARO_ENV, descriptors = new Map()
  process.env.TARO_ENV = env
  for (const [k,v] of Object.entries(globals)) {
    descriptors.set(k,Object.getOwnPropertyDescriptor(globalThis,k))
    Object.defineProperty(globalThis,k,{value:v,configurable:true,writable:true})
  }
  try { await body() } finally {
    for (const [k,d] of descriptors) if (d) Object.defineProperty(globalThis,k,d); else delete globalThis[k]
    if (before === undefined) delete process.env.TARO_ENV; else process.env.TARO_ENV = before
  }
}
const browser = (nav, rest={}) => ({ window:{isSecureContext:true, location:{assign(){ throw Error('test must provide synthetic dialer') }}},
  document:{visibilityState:'visible'},navigator:{userActivation:{isActive:true},...nav},...rest })

test('SSR / 未安装原生扩展：安全导入、统一降级，不假装读取位置或分享', async () => {
  await fixture('web', {window:undefined, document:undefined}, async () => {
    await unsupported(location.get()); await unsupported(clipboard.copy('synthetic')); await unsupported(share.text('synthetic'))
    await unsupported(phone.call('2025550100')); await unsupported(setExpoLocationHost())
  })
  await unsupported(nativeLocation.get()); await unsupported(nativeClipboard.copy('synthetic'))
  await unsupported(nativeShare.file('file:///synthetic.txt'))
})

test('微信位置：只请求 wgs84，保留真实零值而不是默认为零，过滤不需要的字段', async () => {
  let calls=0
  await fixture('weapp', {wx:{getLocation(o) {
    calls++; assert.equal(o.type,'wgs84'); assert.equal(o.isHighAccuracy,undefined)
    o.success({latitude:0,longitude:0,accuracy:0, altitude:100, speed:100, personal:'discard'})
  }}}, async () => {
    assert.equal(calls,0)
    assert.deepEqual(await ok(location.get()),{latitude:0,longitude:0,accuracy:0,crs:'WGS84'})
    assert.equal(calls,1)
  })
})

test('微信定位：拒绝/取消/缺能力分别返回，不重试或伪造坐标', async () => {
  let calls=0, mode='deny'
  await fixture('weapp', {wx:{getLocation(o){calls++;o.fail({errMsg:'getLocation:fail auth '+mode})}}}, async () => {
    await assertFail(location.get(),'permission_denied'); mode='cancel'; await assertFail(location.get(),'cancelled')
    assert.equal(calls,2)
  })
  await fixture('weapp',{wx:{}},()=>unsupported(location.get()))
})

test('位置检查：异常经纬度不产出成功；未知精度返回 null；不缓存成功结果', async () => {
  let point=coords,calls=0
  const geo=createLocation(()=>({platform:'TEST',read:async()=>{calls++;return point}}))
  for (point of [{},{latitude:NaN,longitude:10},{latitude:91,longitude:0},{latitude:1,longitude:181}])
    await assertFail(geo.get(),'unavailable')
  point={latitude:90,longitude:-180,accuracy:-1}
  assert.deepEqual(await ok(geo.get()),{latitude:90,longitude:-180,accuracy:null,crs:'WGS84'})
  for(const timeoutMs of [0,NaN,120001,'15']) await assertFail(geo.get({timeoutMs}),'execution_failed')
  assert.equal(calls,5)
})

test('微信定位：超时后丢弃迟到结果、解除占用；并行点击不叠加授权', async () => {
  let late,calls=0
  await fixture('weapp',{wx:{getLocation(o){calls++; if(calls===1)late=o.success;else o.success(coords)}}},async()=>{
    const first=location.get({timeoutMs:15}); await assertFail(location.get(),'unavailable')
    await assertFail(first,'unavailable'); late({latitude:1,longitude:2})
    assert.equal((await ok(location.get())).latitude,coords.latitude); assert.equal(calls,2)
  })
})

test('H5：系统单次位置，无缓存、无跟踪、无远程查询；只在可见点击时读取',async()=>{
  let reads=0
  const geolocation={getCurrentPosition(success,_,opt){reads++;assert.deepEqual(opt,{enableHighAccuracy:false,maximumAge:0,timeout:800});success({coords})}}
  await fixture('h5',browser({geolocation}),async()=>{
    assert.equal((await ok(location.get({timeoutMs:800}))).crs,'WGS84')
    navigator.userActivation.isActive=false; await assertFail(location.get(),'unavailable')
    navigator.userActivation.isActive=true;document.visibilityState='hidden';await assertFail(location.get(),'unavailable')
    window.isSecureContext=false;await unsupported(location.get());assert.equal(reads,1)
  })
})

test('H5 定位错误按数字状态分类，即使原生文案带输入也不回显',async()=>{
  let code=1
  await fixture('h5',browser({geolocation:{getCurrentPosition(_,fail){fail({code,message:'PII-NEVER-LOG'})}}}),async()=>{
    const a=await location.get(); assert.equal(a.reason,'permission_denied');assert.ok(!a.message.includes('PII'))
    code=2;await assertFail(location.get(),'unavailable');code=3;await assertFail(location.get(),'unavailable')
  })
})

function expo(extra={},active=()=>true) {
  const counters={enabled:0,pre:0,ask:0,read:0}
  const api={async hasServicesEnabledAsync(){counters.enabled++;return true},
    async getForegroundPermissionsAsync(){counters.pre++;return unknown},
    async requestForegroundPermissionsAsync(){counters.ask++;return allowed},
    async getCurrentPositionAsync(o){counters.read++;assert.deepEqual(o,{mayShowUserSettingsDialog:false});return {coords}},...extra}
  return {geo:createLocation(()=>({platform:'NATIVE',read:expoPosition(api,active)})), counters}
}

test('Expo 前台定位：未决定时只弹一次，已授权不再弹；不请求后台、不开系统高精度对话框',async()=>{
  const {geo,counters}=expo()
  assert.deepEqual(counters,{enabled:0,pre:0,ask:0,read:0})
  assert.equal((await ok(geo.get())).longitude,coords.longitude);assert.deepEqual(counters,{enabled:1,pre:1,ask:1,read:1})
  const granted=expo({async getForegroundPermissionsAsync(){return allowed}})
  await ok(granted.geo.get());assert.equal(granted.counters.ask,0)
})

test('Expo 前台定位：已拒绝、不能再问、授权拒绝均不读取，不自动开设置',async()=>{
  for (const p of [denied,{...denied,canAskAgain:true},{...unknown,canAskAgain:false}]) {
    const {geo,counters}=expo({async getForegroundPermissionsAsync(){return p}})
    await assertFail(geo.get(),'permission_denied');assert.equal(counters.ask,0);assert.equal(counters.read,0)
  }
  const a=expo({async requestForegroundPermissionsAsync(){return denied}})
  await assertFail(a.geo.get(),'permission_denied');assert.equal(a.counters.read,0)
})

test('Expo 前台定位：服务关闭/切去后台/等待超时无坐标；授权返回后后台不启动读取',async()=>{
  const off=expo({async hasServicesEnabledAsync(){return false}})
  await assertFail(off.geo.get(),'unavailable');assert.equal(off.counters.ask,0)
  let foreground=true
  const switched=expo({async requestForegroundPermissionsAsync(){foreground=false;return allowed}},()=>foreground)
  await assertFail(switched.geo.get(),'unavailable');assert.equal(switched.counters.read,0)
  const slow=defer();const timed=expo({async getCurrentPositionAsync(){return slow.promise}})
  await assertFail(timed.geo.get({timeoutMs:5}),'unavailable');slow.resolve({coords})
})

test('微信系统工具：同一公开 API、只交接给系统；文本分享不暗中复制',async()=>{
  const events=[]
  await fixture('weapp',{wx:{
    makePhoneCall(o){events.push(['dial',o.phoneNumber]);o.success({})},
    setClipboardData(o){events.push(['copy',o.data]);o.success({})},
    shareFileMessage(o){events.push(['file',o.filePath,o.fileName]);o.success({})}
  }},async()=>{
    await ok(phone.call('+1 (202) 555-0100'));await ok(clipboard.copy(''));await unsupported(share.text('secret'))
    await ok(share.file({name:'s.txt',path:'wxfile://tmp/s.txt'}));await ok(share.file('http://tmp/s.txt'))
    assert.deepEqual(events,[['dial','+12025550100'],['copy',''],['file','wxfile://tmp/s.txt','s.txt'],['file','http://tmp/s.txt',undefined]])
  })
})

test('非法号码、控制参数、远程文件、非法文件名在调用前被拦截',async()=>{
  let calls=0
  await fixture('weapp',{wx:{makePhoneCall(){calls++},shareFileMessage(){calls++}}},async()=>{
    for(const input of ['*123#','tel:1234','123;88','123\n456','abc','','11','123456789012345678'])
      await assertFail(phone.call(input),'execution_failed')
    for(const file of ['https://example.invalid/f','wxfile://tmp/a\u0000b',{name:'../bad',path:'wxfile://tmp/good'}])
      await assertFail(share.file(file),'execution_failed')
    assert.equal(calls,0)
  })
})

test('系统动作：等待面板时不叠加，原生取消不算成功，关闭后可重新操作',async()=>{
  let finish,dials=0
  await fixture('weapp',{wx:{shareFileMessage(o){finish=o.fail},makePhoneCall(o){dials++;o.success({})}}},async()=>{
    const pending=share.file('wxfile://tmp/f')
    await assertFail(phone.call('2025550100'),'unavailable'); assert.equal(dials,0)
    finish({errMsg:'shareFileMessage:fail cancel'});await assertFail(pending,'cancelled')
    await ok(phone.call('2025550100')); assert.equal(dials,1)
  })
})

test('H5：模拟系统处理器，不触及真实剪贴板、实际拨号或外部分享；文件需 canShare',async()=>{
  const events=[]
  const nav={clipboard:{async writeText(s){events.push(['copy',s])}},async share(d){events.push(['share',d])},canShare(){return true}}
  await fixture('h5',browser(nav),async()=>{
    window.location.assign=s=>events.push(['dial',s])
    await ok(phone.call('202-555-0100'));await ok(clipboard.copy('X'));await ok(share.text('Y'))
    await ok(share.file({name:'f.txt',blob:new Blob(['Z'],{type:'text/plain'})}))
    assert.deepEqual(events.slice(0,3),[['dial','tel:2025550100'],['copy','X'],['share',{text:'Y'}]])
    assert.equal(events[3][1].files[0].name,'f.txt');assert.equal(await events[3][1].files[0].text(),'Z')
    navigator.canShare=()=>false;await unsupported(share.file({name:'f.txt',blob:new Blob(['Z'])}))
    await assertFail(share.file('/tmp/f'),'execution_failed')
    navigator.userActivation.isActive=false;await assertFail(phone.call('2025550100'),'unavailable')
    await assertFail(clipboard.copy('never'),'unavailable')
    assert.equal(events.length,4)
  })
})

test('可选 Expo 剪贴板/文件分享：实际绑定入口、不回退明文或外链、可解除',async()=>{
  let writes=0,shares=0,available=true
  setNativeActionHosts({clipboard:{async setStringAsync(s){writes++;return s==='ok'}},
    sharing:{async isAvailableAsync(){return available},async shareAsync(uri){assert.equal(uri,'file:///tmp/fixture');shares++}}})
  try {
    await ok(nativeClipboard.copy('ok'));await assertFail(nativeClipboard.copy('bad'),'execution_failed')
    await ok(nativeShare.file('file:///tmp/fixture'));await assertFail(nativeShare.file('https://outside.invalid/x'),'execution_failed')
    available=false;await unsupported(nativeShare.file('file:///tmp/fixture'));assert.equal(shares,1);assert.equal(writes,2)
  } finally { setNativeActionHosts() }
  await unsupported(nativeClipboard.copy('no'))
})

test('RN 内置系统 UI：标准 tel 交接，不调用电话权限；分享拒绝/取消不会声称送达',async()=>{
  let action='dismissedAction', dial
  const api=nativeActions(()=>({Linking:{async openURL(url){dial=url}},Share:{sharedAction:'sharedAction',dismissedAction:'dismissedAction',
    async share(x){assert.deepEqual(x,{message:'sample'});return {action}}}}),()=>({}))
  await ok(api.phone.call('+12025550111'));assert.equal(dial,'tel:+12025550111')
  await assertFail(api.share.text('sample'),'cancelled');action='sharedAction';await ok(api.share.text('sample'))
  action='unknown';await assertFail(api.share.text('sample'),'unavailable')
})

test('剪贴板仅在明确调用 read 时单次读取，不支持或 H5 后台/无手势不读系统，不泄露原始报错',async()=>{
 let calls=0
 await fixture('weapp',{wx:{getClipboardData(o){calls++;o.success({data:'仅此合成项'})}}},async()=>{
   assert.equal(calls,0);assert.equal(await ok(clipboard.read()),'仅此合成项');assert.equal(calls,1)
 })
 await fixture('h5',browser({clipboard:{readText:async()=>{calls++;return '合成浏览器项'}}}),async()=>{
   document.visibilityState='hidden';await assertFail(clipboard.read(),'unavailable')
   document.visibilityState='visible';navigator.userActivation.isActive=false;await assertFail(clipboard.read(),'unavailable')
   navigator.userActivation.isActive=true;assert.equal(await ok(clipboard.read()),'合成浏览器项');assert.equal(calls,2)
   window.isSecureContext=false;await unsupported(clipboard.read());assert.equal(calls,2)
 })
 await fixture('weapp',{wx:{getClipboardData(o){o.fail({errMsg:'getClipboardData:fail auth deny PRIVATE-TEST'})}}},async()=>{
   const denied=await clipboard.read();assert.equal(denied.reason,'permission_denied');assert.ok(!denied.message.includes('PRIVATE-TEST'))
 })
 const native=nativeActions(()=>({AppState:{currentState:'active'}}),()=>({clipboard:{getStringAsync:async()=>{calls++;return '系统样本'}}}))
 assert.equal(await ok(native.clipboard.read()),'系统样本')
 const background=nativeActions(()=>({AppState:{currentState:'background'}}),()=>({clipboard:{getStringAsync:async()=>{calls++;return '不应读取'}}}))
 await assertFail(background.clipboard.read(),'unavailable');assert.equal(calls,3)
})
