import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
const rn='data:text/javascript,'+encodeURIComponent(`
export const Platform={OS:process.env.TEST_PLATFORM}, PermissionsAndroid={}, listeners=new Set(), calls=[]
export const AccessibilityInfo={async isScreenReaderEnabled(){return false},async isReduceMotionEnabled(){return true}}
export const Linking={async sendIntent(action){calls.push(action)}}
export const AppState={currentState:'active',addEventListener(e,fn){listeners.add(fn);return {remove:()=>listeners.delete(fn)}}}
export function move(state){AppState.currentState=state;for(const l of listeners)l(state)}
`)
registerHooks({resolve(name,ctx,next){return name==='react-native'?{url:rn,shortCircuit:true}:next(name,ctx)}})
const {accessibility}=await import('sindremobile/system/actions')
const runtime=await import('react-native')
const {Platform,AccessibilityInfo,AppState,Linking,move,calls,listeners}=runtime
// Metro 的惰性 require 通过本子进程受控宿主映射；不访问真实设备。
globalThis.require=name=>{assert.equal(name,'react-native');return runtime}
assert.deepEqual(await accessibility.getStatus(),{ok:true,value:{screenReader:false,reduceMotion:true}})
assert.deepEqual(calls,[])
if(Platform.OS==='ios')assert.equal((await accessibility.openSettings()).reason,'unsupported')
else {
  const screen=AccessibilityInfo.isScreenReaderEnabled
  AccessibilityInfo.isScreenReaderEnabled=async()=>{throw Error('physical unavailable')}
  assert.deepEqual(await accessibility.getStatus(),{ok:true,value:{screenReader:null,reduceMotion:true}})
  AccessibilityInfo.isScreenReaderEnabled=screen
  for (const state of ['background','inactive',null,undefined]) {
    move(state)
    assert.equal((await accessibility.openSettings()).reason,'unavailable')
  }
  move('active')
  assert.deepEqual(calls,[])
  assert.equal((await accessibility.openSettings({timeoutMs:0})).reason,'execution_failed')
  assert.equal((await accessibility.openSettings({signal:AbortSignal.abort()})).reason,'cancelled')
  const wait=accessibility.openSettings({timeoutMs:1000})
  assert.equal((await accessibility.openSettings()).reason,'unavailable')
  assert.deepEqual(calls,['android.settings.ACCESSIBILITY_SETTINGS'])
  const early=Symbol()
  move('inactive');move('active')
  assert.equal(await Promise.race([wait,new Promise(r=>setTimeout(()=>r(early),5))]),early)
  AccessibilityInfo.isScreenReaderEnabled=async()=>true
  move('background');move('active')
  assert.deepEqual(await wait,{ok:true,value:{screenReader:true,reduceMotion:true}})
  assert.equal(listeners.size,0)
  assert.equal((await accessibility.openSettings({timeoutMs:5})).reason,'unavailable')
  assert.equal(listeners.size,0)
  const c=new AbortController(), pending=accessibility.openSettings({signal:c.signal})
  c.abort()
  assert.equal((await pending).reason,'cancelled')
  assert.equal(listeners.size,0)
  Linking.sendIntent=async()=>{throw Error('private platform error')}
  const failed=await accessibility.openSettings()
  assert.equal(failed.reason,'unavailable');assert.ok(!failed.message.includes('private'))
  assert.equal(listeners.size,0);assert.equal(AppState.currentState,'active')
}
