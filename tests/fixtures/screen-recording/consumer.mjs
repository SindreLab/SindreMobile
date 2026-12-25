import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
const platform=process.env.SCREEN_FIXTURE_OS
const rn='data:text/javascript,'+encodeURIComponent(
  'export const Platform={OS:'+JSON.stringify(platform)+'}, AppState={currentState:"active"}, Linking={}, PermissionsAndroid={};'
)
registerHooks({resolve(spec,ctx,next){return spec==='react-native'?{url:rn,shortCircuit:true}:next(spec,ctx)}})
const {AppState}=await import('react-native')
const {screen,setScreenRecordingHost}=await import('sindremobile/hardware/controls')
const id='10000000-0000-4000-9000-000000000002'
const expected={id,uri:'file:///data/user/0/demo/cache/sindre-screen-recordings/'+id+'.mp4',bytes:999,durationMs:2300}
let seconds=[],complete,stopCount=0,released=[]
setScreenRecordingHost({
  record(s){seconds.push(s);return new Promise(res=>{complete=res})},
  async stopRecording(){stopCount++;complete?.(expected);return !!complete},
  async release(k){released.push(k);return released.length===1},
})
if (platform==='ios') {
  assert.equal((await screen.record()).reason,'unsupported')
  assert.equal((await screen.stopRecording()).reason,'unsupported')
  assert.equal(seconds.length,0)
} else {
  AppState.currentState='background'
  assert.equal((await screen.record()).reason,'unavailable'); assert.equal(seconds.length,0)
  AppState.currentState='active'
  for(const maxSeconds of [NaN,0,1.5,121])assert.equal((await screen.record({maxSeconds})).reason,'execution_failed')
  assert.equal(seconds.length,0)
  const active=screen.record()
  assert.deepEqual(seconds,[30]); assert.equal((await screen.record()).reason,'unavailable')
  assert.deepEqual(await screen.stopRecording(),{ok:true,value:true}); assert.equal(stopCount,1)
  const clip=await active; assert.equal(clip.ok,true);assert.equal(clip.value.uri,expected.uri)
  assert.equal(clip.value.mimeType,'video/mp4');assert.equal(clip.value.durationMs,expected.durationMs)
  assert.deepEqual(await clip.value.release(),{ok:true,value:true})
  assert.deepEqual(await clip.value.release(),{ok:true,value:false});assert.deepEqual(released,[id,id])
  for(const [code,reason] of [['ERR_SCREEN_DENIED','permission_denied'],['ERR_SCREEN_CANCELLED','cancelled'],
    ['ERR_SCREEN_UNAVAILABLE','unavailable'],['ERR_SCREEN_UNSUPPORTED','unsupported'],['OTHER','execution_failed']]){
    setScreenRecordingHost({record:async s=>{assert.equal(s,120);throw Object.assign(new Error('private'),{code})}})
    const r=await screen.record({maxSeconds:120});assert.equal(r.reason,reason);assert.ok(!r.message.includes('private'))
  }
  setScreenRecordingHost({record:async()=>({...expected,uri:'https://not-local.example/video'})})
  assert.equal((await screen.record()).reason,'execution_failed')
  setScreenRecordingHost(undefined);assert.equal((await screen.record()).reason,'unsupported')
}
