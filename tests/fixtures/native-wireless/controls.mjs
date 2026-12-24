import assert from 'node:assert/strict'
import {device,haptics,screen,setNativeControlHosts} from 'sindremobile/hardware/controls'
import {usb,infrared,flashlight,setNativePeripheralHost} from 'sindremobile/hardware/peripherals'
import {AppState,Platform,listeners} from './rn.mjs'
const android=Platform.OS==='android'
assert.equal((await device.getBattery()).reason,'unsupported')
let level=.5,system=android,recovered=0,intensity='';const wakeEvents=[]
const driver={device:{modelName:'Device',osVersion:'1.2'},keepAwake:{isAvailableAsync:async()=>true,activateKeepAwakeAsync:async tag=>wakeEvents.push(['on',tag]),deactivateKeepAwake:async tag=>wakeEvents.push(['off',tag])},battery:{getPowerStateAsync:async()=>({batteryLevel:.85,batteryState:3})},
  haptics:{impactAsync:async v=>{intensity=v}},
  brightness:{getBrightnessAsync:async()=>level,setBrightnessAsync:async v=>{level=v;system=false},
    isUsingSystemBrightnessAsync:async()=>system,restoreSystemBrightnessAsync:async()=>{recovered++;level=.5;system=true}}}
setNativeControlHosts(driver);assert.deepEqual((await device.getBattery()).value,{level:.85,state:'full'})
assert.deepEqual((await device.getInfo()).value,{platform:Platform.OS,model:'Device',osVersion:'1.2'})
const wake1=await screen.keepAwake(),wake2=await screen.keepAwake()
assert.equal(wake1.ok,true);assert.equal(wake2.ok,true);await wake2.value.release();assert.equal(wakeEvents.length,1)
await wake1.value.release();assert.deepEqual(wakeEvents.map(x=>x[0]),['on','off']);assert.equal(wakeEvents[0][1],wakeEvents[1][1]);assert.equal(listeners.size,0)
await haptics.medium();assert.equal(intensity,'medium')
await screen.setBrightness(.7);assert.equal(level,.7);await screen.restore();assert.equal(level,.5);assert.equal(recovered,android?1:0)
driver.battery.getPowerStateAsync=async()=>({batteryLevel:-1,batteryState:0})
assert.equal((await device.getBattery()).reason,'unavailable')
let emitted=0,closed=0,torches=[],ready
const bridge={listUsb:async()=>[{id:'demo',vendorId:1,productId:2}],
  openUsb:async()=>true,closeUsb:async()=>{closed++},setTorch:async v=>{torches.push(v);return true},
  hasInfraredEmitter:async()=>true,transmitInfrared:async(f,w)=>{emitted++;assert.equal(f,38000);assert.deepEqual(w,[500,500])}}
setNativePeripheralHost(bridge)
if(android){
  assert.equal((await usb.scan()).value[0].id,'demo')
  const a=await usb.connect('demo');assert.equal(a.ok,true);await a.value.close();assert.equal(closed,1)
  bridge.openUsb=()=>new Promise(r=>{ready=r})
  const ctrl=new AbortController(),pending=usb.connect('demo',{signal:ctrl.signal});await Promise.resolve();ctrl.abort()
  assert.equal((await pending).reason,'cancelled');ready(true);await new Promise(r=>setTimeout(r,0));assert.equal(closed,2)
  const state=v=>{AppState.currentState=v;for(const fn of [...listeners])fn(v)}
  const wait=()=>new Promise(r=>setImmediate(r))
  let opens=0,consent,attempt,withdrawn=[]
  bridge.authorizeUsb=(id,mark)=>{assert.equal(id,'demo');attempt=mark;return new Promise(r=>{consent=r})}
  bridge.cancelUsbAuthorization=async mark=>{withdrawn.push(mark)}
  bridge.openUsb=async()=>{assert.equal(AppState.currentState,'active');opens++;return true}
  const approved=usb.connect('demo',{timeoutMs:5000});await wait()
  assert.equal((await usb.connect('demo')).reason,'unavailable')
  state('background');consent(true);await wait();assert.equal(opens,0)
  state('active');const active=await approved;assert.equal(active.ok,true);assert.equal(opens,1)
  state('background');await wait();assert.equal((await active.value.close()).value,false);state('active')
  const token=new AbortController(),denied=usb.connect('demo',{signal:token.signal});await wait()
  const old=attempt;token.abort();assert.equal((await denied).reason,'cancelled');assert.deepEqual(withdrawn,[old])
  consent(true);await wait();assert.equal(opens,1);assert.equal(listeners.size,0)
  assert.deepEqual((await infrared.isSupported()).value,{send:true,receive:false})
  assert.equal((await infrared.send({carrierHz:38000,patternUs:[500,500]})).ok,true);assert.equal(emitted,1)
  assert.equal((await infrared.send({carrierHz:38000,patternUs:[2_000_000]})).ok,false);assert.equal(emitted,1)
}else{
  assert.equal((await usb.scan()).reason,'unsupported');assert.equal((await infrared.send({carrierHz:38000,patternUs:[500]})).reason,'unsupported')
}
const wave={carrierHz:38000,patternUs:[200,800]};setNativePeripheralHost(bridge,{capture:async()=>wave})
assert.deepEqual((await infrared.receive()).value,wave)
assert.equal((await flashlight.on()).ok,true);AppState.currentState='background';for(const f of [...listeners])f('background')
await new Promise(r=>setTimeout(r,0));assert.deepEqual(torches,[true,false]);assert.equal((await flashlight.off()).value,false);assert.equal(listeners.size,0)
assert.equal((await device.getBattery()).reason,'unavailable')
