import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {device,haptics,screen} from 'sindremobile/hardware/controls'
import {flashlight,usb,infrared} from 'sindremobile/hardware/peripherals'

const tick=()=>new Promise(r=>setTimeout(r,0))
function env(name, v) {const old=Object.getOwnPropertyDescriptor(globalThis,name);Object.defineProperty(globalThis,name,{value:v,configurable:true})
  return ()=>{if(old)Object.defineProperty(globalThis,name,old);else delete globalThis[name]} }
test('微信真实包入口：亮度只覆盖自己设置的值；手动更改、失败、自动恢复和重复释放',async()=>{
  const old=process.env.TARO_ENV; process.env.TARO_ENV='weapp'
  const seen=new Set();const wakes=[];let brightness=.4,vibrate,fail=false
  const undo=env('wx',{getDeviceInfo:()=>({platform:'android',model:'Example',system:'Android 14',deviceId:'PRIVATE'}),
    setKeepScreenOn:o=>{wakes.push(o.keepScreenOn);o.success({})},getScreenBrightness:o=>o.success({value:brightness}),
    setScreenBrightness:o=>{if(fail)o.fail({errMsg:'auth deny'});else{brightness=o.value;o.success({})}},
    onAppHide:f=>seen.add(f),offAppHide:f=>seen.delete(f),getBatteryInfo:o=>o.success({level:62,isCharging:false}),
    vibrateShort:o=>{vibrate=o.type;o.success({})}})
  try{
    assert.deepEqual((await device.getInfo()).value,{platform:'android',osVersion:'Android 14',model:'Example'})
    const a=await screen.keepAwake(),b=await screen.keepAwake()
    assert.equal(a.ok,true);assert.equal(b.ok,true);assert.deepEqual(wakes,[true])
    assert.equal((await a.value.release()).value,true);assert.deepEqual(wakes,[true])
    for(const cb of [...seen]) cb();await tick();assert.deepEqual(wakes,[true,false]);assert.equal(seen.size,0)
    assert.equal((await b.value.release()).value,false)
    assert.deepEqual(await device.getBattery(),{ok:true,value:{level:.62,state:'discharging'}})
    assert.equal((await haptics.light()).value,'requested');assert.equal(vibrate,'light')
    haptics.setEnabled(false);assert.equal((await haptics.heavy()).value,'disabled');assert.equal(vibrate,'light')
    assert.equal((await screen.setBrightness(1.1)).ok,false);assert.equal(seen.size,0)
    assert.equal((await screen.setBrightness(.8)).ok,true);assert.equal(seen.size,1);assert.equal(brightness,.8)
    brightness=.6;assert.equal((await screen.restore()).value,true);assert.equal(brightness,.6);assert.equal(seen.size,0)
    await screen.setBrightness(.9);brightness=.33;await screen.setBrightness(.78)
    for(const f of seen)f();await tick();assert.equal(brightness,.33);assert.equal(seen.size,0)
    assert.equal((await screen.restore()).value,false)
    fail=true;assert.equal((await screen.setBrightness(.8)).reason,'permission_denied');assert.equal(seen.size,0)
  }finally{haptics.setEnabled(true);undo();if(old===undefined)delete process.env.TARO_ENV;else process.env.TARO_ENV=old}
})
test('H5 真实包入口：由用户选 USB，返回匿名会话 ID；借用、重复连接、断开、后台释放与不可见',async()=>{
  const prev=process.env.TARO_ENV;process.env.TARO_ENV='h5'
  const doc=Object.assign(new EventTarget(),{visibilityState:'visible'}),win=new EventTarget()
  let opens=0,closes=0,requests=0,attached=true
  const dev={vendorId:33,productId:41,serialNumber:'MUST-NOT-EXPOSE',opened:false,
    async open(){opens++;this.opened=true},async close(){closes++;this.opened=false}}
  const host={getDevices:async()=>attached?[dev]:[],requestDevice:async options=>{requests++;assert.deepEqual(options,{filters:[{vendorId:33}]});return dev}}
  const roll=[env('document',doc),env('window',win),env('isSecureContext',true),env('navigator',{usb:host})]
  try{
    assert.equal((await usb.request([])).ok,false);assert.equal(requests,0)
    const selected=(await usb.request([{vendorId:33}])).value;assert.equal(requests,1)
    assert.deepEqual(Object.keys(selected).sort(),['id','productId','vendorId']);const key=selected.id
    assert.equal((await usb.scan()).value[0].id,key)
    dev.opened=true;assert.equal((await usb.connect(key)).reason,'unavailable');assert.equal(closes,0);dev.opened=false
    const owner=await usb.connect(key);assert.equal(owner.value.id,key);assert.equal(opens,1)
    assert.equal((await usb.connect(key)).reason,'unavailable')
    assert.equal((await owner.value.close()).value,true);assert.equal((await owner.value.close()).value,false)
    const another=await usb.connect(key);doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'));await tick()
    assert.equal(closes,2);assert.equal((await another.value.close()).value,false);assert.equal((await usb.scan()).reason,'unavailable')
    doc.visibilityState='visible';attached=false;assert.deepEqual((await usb.scan()).value,[]);assert.equal((await usb.connect(key)).ok,false)
  }finally{roll.reverse().forEach(f=>f());if(prev===undefined)delete process.env.TARO_ENV;else process.env.TARO_ENV=prev}
})
test('H5 手电筒：必须读回已开启状态，不录音；撤回授权等待后迟到的摄像头也释放',async()=>{
  const prev=process.env.TARO_ENV;process.env.TARO_ENV='h5';let torch=false,stopped=0,late
  const t={getCapabilities:()=>({torch:true}),applyConstraints:async v=>{assert.deepEqual(v.advanced,[{torch:true}])},
    getSettings:()=>({torch}),stop:()=>stopped++}
  const stream={getVideoTracks:()=>[t],getTracks:()=>[t]}
  const n={mediaDevices:{getUserMedia:async v=>{assert.equal(v.audio,false);return stream}}}
  const roll=[env('document',Object.assign(new EventTarget(),{visibilityState:'visible'})),env('window',new EventTarget()),env('isSecureContext',true),env('navigator',n)]
  try{
    assert.equal((await flashlight.on()).reason,'unavailable');assert.equal(stopped,1)
    torch=true;assert.equal((await flashlight.on()).ok,true);assert.equal((await flashlight.off()).value,true);assert.equal(stopped,2)
    n.mediaDevices.getUserMedia=()=>new Promise(r=>{late=r})
    const running=flashlight.on({timeoutMs:5000});await tick();assert.equal((await flashlight.off()).value,false)
    assert.equal((await running).reason,'cancelled');assert.equal((await flashlight.on()).reason,'unavailable')
    late(stream);await tick();assert.equal(stopped,3)
    assert.deepEqual((await infrared.isSupported()).value,{send:false,receive:false});assert.equal((await infrared.receive()).reason,'unsupported')
  }finally{roll.reverse().forEach(f=>f());if(prev===undefined)delete process.env.TARO_ENV;else process.env.TARO_ENV=prev}
})
for(const os of ['android','ios']) test('原生公开入口：'+os+' 控制与受控外设',()=>{
  const root=fileURLToPath(new URL('./fixtures/native-wireless/',import.meta.url))
  const r=spawnSync('node',['--conditions=react-native','--import',pathToFileURL(root+'hook.mjs').href,root+'controls.mjs'],{encoding:'utf8',env:{...process.env,FIXTURE_OS:os},timeout:15_000})
  assert.equal(r.status,0,r.stdout+r.stderr+String(r.error??''))
})
