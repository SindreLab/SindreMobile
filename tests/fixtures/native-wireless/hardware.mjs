import assert from 'node:assert/strict'
import { bluetooth } from 'sindremobile/hardware/bluetooth'
import { setNativeWirelessHosts } from 'sindremobile/hardware/wireless'
import { biometric,setExpoBiometricHost } from 'sindremobile/hardware/biometric'
import { nfc,setNativeNfcHost } from 'sindremobile/hardware/nfc'
import { grants,listeners } from './rn.mjs'
const tick=()=>new Promise(yes=>setImmediate(yes)),id='02:00:00:00:00:01'
assert.equal((await bluetooth.pair(id)).reason,'unsupported')
assert.equal((await nfc.read()).reason,'unsupported')
assert.equal((await biometric.verify()).reason,'unsupported')
let response={success:true},resolve,stale=false,hardware=true,enrolled=true,times=0
const api={hasHardwareAsync:async()=>hardware,isEnrolledAsync:async()=>enrolled,authenticateAsync:async opts=>{
  times++;assert.equal(opts.disableDeviceFallback,true);assert.equal(opts.fallbackLabel,'');assert.equal(opts.biometricsSecurityLevel,'strong')
  return stale ? new Promise(r=>resolve=r) : response}}
assert.equal(setExpoBiometricHost(api).ok,true)
assert.equal((await biometric.verify()).value,true)
response={success:true,warning:'no Face ID configured'};assert.equal((await biometric.verify()).ok,false)
response={success:false,error:'user_cancel'};assert.equal((await biometric.verify()).reason,'cancelled')
hardware=false;assert.equal((await biometric.verify()).reason,'unsupported')
hardware=true;enrolled=false;assert.equal((await biometric.verify()).reason,'unavailable')
assert.equal(times,3)
enrolled=true;stale=true;const busy=biometric.verify();await tick()
assert.equal((await biometric.verify()).reason,'unavailable')
for(const f of listeners)f('background')
resolve({success:true});assert.equal((await busy).reason,'cancelled');assert.equal(listeners.size,0)
const calls=[],pairDriver={start:async()=>calls.push('start'),createBond:async(...args)=>calls.push(args),
  bonded:[], getBondedPeripherals:async function(){return this.bonded}}
setNativeWirelessHosts({pairing:pairDriver})
if(process.env.FIXTURE_OS==='android'){
  assert.equal((await bluetooth.pair(id)).reason,'permission_denied');assert.equal(calls.length,0)
  grants.add('BLUETOOTH_CONNECT')
  assert.equal((await bluetooth.pair(id)).reason,'unavailable');assert.deepEqual(calls,['start',[id]])
  pairDriver.bonded=[{id}];assert.equal((await bluetooth.pair(id)).value.id,id);assert.equal(calls.length,3)
}else{assert.equal((await bluetooth.pair(id)).reason,'unsupported');assert.equal(calls.length,0)}
let raw=[2,101,110,72,105],pending,block=false
const nfcCalls=[],nd={isSupported:async tech=>tech==='Ndef',start:async()=>{},requestTechnology:async tech=>{
  nfcCalls.push('request '+tech)
  if(block)return new Promise((_,no)=>pending=no)
},getTag:async()=>({id:'UNKNOWN-PRIVATE-ID',ndefMessage:[{type:[84],payload:raw}]}),cancelTechnologyRequest:async()=>{
  nfcCalls.push('cancel');pending?.(new Error('stopped'));pending=undefined}}
assert.equal(setNativeNfcHost(nd,'IsoDep').ok,false)
assert.equal(setNativeNfcHost(nd,'Ndef').ok,true)
const r=await nfc.read();raw.fill(0);assert.deepEqual(r,{ok:true,value:[{type:Uint8Array.of(84),payload:Uint8Array.of(2,101,110,72,105)}]})
block=true;const controller=new AbortController(),job=nfc.read({signal:controller.signal});await tick()
assert.equal((await nfc.read()).reason,'unavailable');controller.abort();assert.equal((await job).reason,'cancelled')
assert.deepEqual(nfcCalls,['request Ndef','cancel','request Ndef','cancel']);assert.equal(listeners.size,0)
await import('./sensor.mjs')
