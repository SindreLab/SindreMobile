import assert from 'node:assert/strict'
import { wifi } from 'sindremobile/hardware/wifi'
import { bluetooth } from 'sindremobile/hardware/bluetooth'
import { permission } from 'sindremobile/system/permission'
import { setNativeWirelessHosts } from 'sindremobile/hardware/wireless'
import {calls,grants,listeners,Platform,setRefusal,AppState} from './rn.mjs'
const tick=()=>new Promise(r=>setTimeout(r,0)), good=r=>{assert.equal(r.ok,true,JSON.stringify(r));return r.value}
const fail=(r,reason)=>{assert.equal(r.ok,false,JSON.stringify(r));assert.equal(r.reason,reason)}
const old=console.warn,reports=[]
console.warn=(...args)=>{reports.push(args.join(' '))}
assert.deepEqual(calls,[])
const ios=Platform.OS==='ios'
if(process.env.FIXTURE_MISSING==='yes'){
  fail(await bluetooth.scan({durationMs:1}),'unsupported')
  fail(await wifi.getConnected(),'unsupported')
  if(ios)fail(await permission.getStatus('camera'),'unsupported')
  assert.deepEqual(calls,[])
  console.warn=old;process.exit(0)
}
let iosRefused=false,ssid='fixture-only-a',reads=0,joins=0,joinMode='yes'
let factoryCount=0,stops=0,opens=0,scans=0,lastFilter,closing=0,late,delay=false
let connected=new Set(),disconnectEvents=new Map(),startFault=false
const driver={
  async state(){return 'PoweredOn'},
  startDeviceScan(f,options,cb){scans++;lastFilter=f;assert.equal(options.allowDuplicates,false)
    if(startFault){cb(new Error('fixture-only-secret'),null);return}
    cb(null,{id:'fixture-selected',name:'a',rssi:-30,localName:null})
    cb(null,{id:'fixture-selected',name:null,rssi:-20,localName:'b'})
  }, async stopDeviceScan(){stops++},
  async isDeviceConnected(id){return connected.has(id)},
  async connectToDevice(id,opts){opens++;assert.equal(opts.autoConnect,false)
    if(delay)await new Promise(r=>{late=r});connected.add(id);return {id}},
  async cancelDeviceConnection(id){closing++;connected.delete(id);disconnectEvents.get(id)?.(null,{id});return {id}},
  onDeviceDisconnected(id,cb){disconnectEvents.set(id,cb);return{remove(){disconnectEvents.delete(id)}}}
}
setNativeWirelessHosts({
  wifi:{async getCurrentWifiSSID(){reads++;return ssid},async connectToProtectedSSIDOnce(target,p,w,j){
    joins++;assert.equal(p,'fixture-only-password'); assert.equal(w,false);assert.equal(j,true)
    if(joinMode==='cancel')throw Object.assign(new Error(p),{code:'userDenied'})
    if(joinMode==='yes')ssid=target
  }},
  bluetooth:()=>{factoryCount++;return driver},
  iosPermissions:{async check(p){calls.push(['check',p]);return grants.has(p)?'granted':'denied'},async request(p){
    calls.push(['request',p]);if(!iosRefused)grants.add(p);return grants.has(p)?'granted':'blocked'}},
})
assert.deepEqual(calls,[]);assert.equal(factoryCount,0);assert.equal(reads,0)
assert.equal(good(await permission.getStatus('location')).next,'request')
fail(await wifi.getConnected(),'permission_denied');assert.equal(reads,0)
fail(await bluetooth.scan({durationMs:1}),'permission_denied');assert.equal(factoryCount,0)
good(await permission.ensure('location'))
assert.deepEqual(good(await wifi.getConnected()),{ssid})
assert.equal(good(await wifi.isConnected('FIXTURE-ONLY-A')),false)
ssid='<unknown ssid>';fail(await wifi.isConnected('fixture-only-a'),'unavailable');ssid='fixture-only-a'
if(ios){
 fail(await wifi.openSettings(),'unsupported')
 assert.deepEqual(good(await wifi.connect('fixture-only-b','fixture-only-password')),{ssid:'fixture-only-b'})
 joinMode='mismatch';fail(await wifi.connect('other','fixture-only-password'),'unavailable')
 joinMode='cancel';fail(await wifi.connect('other','fixture-only-password'),'cancelled')
 assert.equal(joins,3)
}else{
 assert.equal(good(await wifi.openSettings()),undefined);assert(calls.some(x=>x[0]==='intent'&&x[1]==='android.settings.WIFI_SETTINGS'))
 fail(await wifi.connect('fixture-only-b','fixture-only-password'),'unsupported');assert.equal(joins,0)
}
iosRefused=true;setRefusal(true)
fail(await permission.request('camera'),'permission_denied')
const n=calls.filter(x=>x[0]==='request').length
fail(await permission.ensure('camera'),'permission_denied');assert.equal(calls.filter(x=>x[0]==='request').length,n)
iosRefused=false;setRefusal(false)
const settings=permission.openSettings('camera',{timeoutMs:300});await tick()
let returned=false;settings.then(()=>{returned=true})
listeners.forEach(f=>f('active'));await tick();assert.equal(returned,false)
listeners.forEach(f=>f('background'));grants.add(ios?'ios.permission.CAMERA':'CAMERA');listeners.forEach(f=>f('active'))
assert.equal(good(await settings).state,'granted');assert.equal(listeners.size,0)
fail(await permission.openSettings('camera',{timeoutMs:1}),'unavailable');assert.equal(listeners.size,0)
const cancelSettings=new AbortController();const setting2=permission.openSettings('camera',{signal:cancelSettings.signal});cancelSettings.abort()
fail(await setting2,'cancelled');assert.equal(listeners.size,0)
assert.equal(good(await permission.ensure('bluetooth')).state,'granted')
if(!ios){assert(grants.has('BLUETOOTH_SCAN'));assert(grants.has('BLUETOOTH_CONNECT'))}
fail(await bluetooth.scan({durationMs:1,services:['not-valid']}),'execution_failed')
const found=good(await bluetooth.scan({durationMs:5,services:['180f']}))
assert.deepEqual(found,[{id:'fixture-selected',name:'b',rssi:-20}]);assert.deepEqual(lastFilter,['0000180f-0000-1000-8000-00805f9b34fb'])
assert.equal(stops,1);assert.equal(factoryCount,1)
startFault=true;fail(await bluetooth.scan({durationMs:100}),'unavailable');assert.equal(stops,2);startFault=false
const stop=new AbortController();const running=bluetooth.scan({durationMs:100,signal:stop.signal});await tick();stop.abort()
fail(await running,'cancelled');assert.equal(stops,3)
AppState.currentState='background'
fail(await bluetooth.scan({durationMs:100}),'unavailable');assert.equal(scans,3)
AppState.currentState='active'
const goingAway=bluetooth.scan({durationMs:15000})
await tick();AppState.currentState='background';listeners.forEach(f=>f('background'))
fail(await goingAway,'cancelled');assert.equal(stops,4);assert.equal(listeners.size,0)
AppState.currentState='active'
connected.add('foreign');fail(await bluetooth.connect('foreign'),'unavailable');fail(await bluetooth.disconnect('foreign'),'unavailable');assert(connected.has('foreign'))
assert.deepEqual(good(await bluetooth.connect(found[0].id)),{id:found[0].id});assert.equal(opens,1)
fail(await bluetooth.connect(found[0].id),'unavailable')
const {checkGatt}=await import('./gatt.mjs')
const verifyDropped=await checkGatt(driver,found[0].id)

assert.deepEqual(good(await bluetooth.disconnect(found[0].id)),{id:found[0].id});assert.equal(disconnectEvents.size,0);assert(connected.has('foreign'));verifyDropped()
delay=true;const c=new AbortController();const delayed=bluetooth.connect('fixture-late',{signal:c.signal});await tick();c.abort()
fail(await delayed,'cancelled');fail(await bluetooth.connect('fixture-late'),'unavailable')
late();await tick();await tick();assert(!connected.has('fixture-late'));assert.equal(disconnectEvents.size,0)
fail(await bluetooth.getServices('foreign'),'unsupported')
assert(!reports.join(' ').includes('fixture-'));console.warn=old
console.log('PASS',Platform.OS,'native public entries; fake-only',JSON.stringify({scans,stops,opens,closing,reads,joins}))
