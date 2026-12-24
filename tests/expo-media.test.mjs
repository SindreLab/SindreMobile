import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createExpoAudio } from '../src/media/expo/audio.ts'

const cache='file:///synthetic-cache'
const clip=(platform='android')=>cache+(platform==='ios'?'/ExpoAudio/':'/Audio/')+'recording-12345678-2222-3333-4444-555555555555.m4a'
const tick=()=>new Promise(setImmediate)
function defer() { let resolve;const pending=new Promise(r=>{resolve=r});return {pending,resolve} }
function fixture(platform='android') {
  let state='active',recording=false,mode=false,permission={granted:true,canAskAgain:true},grant=async()=>({granted:true})
  const log=[], watchers=new Set(), listeners={}, play={}, sizes=new Map([[clip(platform),120]])
  let setup = async()=>{}, stop=async()=>{}, path=clip(platform)
  class Recorder {
    get uri(){return path}
    get isRecording(){return recording}
    constructor(options){ log.push(['new',options]) }
    addListener(event,fn){assert.equal(event,'recordingStatusUpdate');listeners.current=fn;return {remove(){delete listeners.current;log.push('unlisten')}}}
    async prepareToRecordAsync(){log.push('prepare');await setup()}
    record(options){assert.equal(state,'active');recording=true;log.push(['start',options])}
    pause(){recording=false;log.push('pause')}
    getStatus(){return {durationMillis:100,isRecording:recording,metering:-30}}
    async stop(){recording=false;log.push('stop');await stop()}
    release(){recording=false;log.push('recorder-release')}
  }
  const host = {
    platform, appState:{ get currentState(){return state},addEventListener(event,fn){
      assert.equal(event,'change');watchers.add(fn);return {remove(){watchers.delete(fn)}}
    }}, cacheUri:()=>cache, file(uri){
      assert.ok(sizes.has(uri),'宿主只能获取已生成的测试缓存')
      return {get size(){return sizes.get(uri)},delete(){sizes.delete(uri);log.push('delete')}}
    },
  }
  const sdk = {
    AudioModule:{AudioRecorder:Recorder},RecordingPresets:{HIGH_QUALITY:{extension:'.m4a',android:{outputFormat:'mpeg4'},ios:{audioQuality:127}}},
    async getRecordingPermissionsAsync(){log.push('permission-check');return permission},
    async requestRecordingPermissionsAsync(){log.push('prompt');return grant()},
    async setAudioModeAsync(next){mode=next.allowsRecording;assert.equal(next.allowsBackgroundRecording,false);
      assert.equal(next.shouldPlayInBackground,false);log.push(mode?'record-mode':'normal-mode')},
    createAudioPlayer(uri,opts){
      assert.equal(opts.allowsExternalPlayback,false);log.push('player')
      return {addListener(e,fn){assert.equal(e,'playbackStatusUpdate');play.current=fn;return {remove(){delete play.current}}},
        play(){log.push('play')},release(){log.push('player-release')}}
    },
  }
  return {audio:createExpoAudio(sdk,host),log,sizes,watchers,
    setState(next){state=next;for(const fn of [...watchers])fn(next)}, recordDone(extra={}){
      recording=false;listeners.current?.({isFinished:true,hasError:false,url:path,...extra})
    },event(v){ play.current?.(v) }, setPermissions(value,get=grant){permission=value;grant=get},
    setPrepare(fn){setup=fn}, setStop(fn){stop=fn},setPath(uri){path=uri}, get mode(){return mode}}
}
const events=(f,name)=>f.log.filter(v=>(Array.isArray(v)?v[0]:v)===name)
test('绑定及后台入口不会申请麦克风；非 Android/iOS 明确不支持',async()=>{
  const f=fixture();assert.deepEqual(f.log,[]);f.setState('background')
  assert.equal((await f.audio.record()).reason,'unavailable');assert.equal((await f.audio.play('synthetic')).reason,'unavailable')
  const other=fixture('web')
  assert.equal((await other.audio.record()).reason,'unsupported');assert.deepEqual(other.log,[])
})
test('Android 原生超时值精确，停止必须等有效文件终态，试音创建设备只在用户动作',async()=>{
  const f=fixture();let started=0
  let settled=false
  const pending=f.audio.record({maxDurationMs:3141,onStart(){started++}}).then(x=>{settled=true;return x})
  await tick();assert.equal(started,1);assert.equal(f.mode,true)
  assert.deepEqual(events(f,'start')[0][1],{forDuration:3.141})
  assert.deepEqual(events(f,'new')[0][1],{extension:'.m4a',android:{outputFormat:'mpeg4'},ios:{audioQuality:127},
    outputFormat:'mpeg4',directory:'cache',numberOfChannels:1,isMeteringEnabled:true})
  assert.equal((await f.audio.play('busy')).reason,'unavailable')
  f.audio.stopRecording();f.audio.stopRecording();await tick()
  assert.equal(settled,false);assert.equal(events(f,'stop').length,1)
  f.recordDone();const r=await pending;assert.equal(r.ok,true);assert.equal(r.value.uri,clip())
  assert.equal(f.mode,false);assert.equal(f.watchers.size,0)
  const playing=f.audio.play(r.value.uri);f.event({isLoaded:true,didJustFinish:false})
  assert.equal(events(f,'player-release').length,0);f.event({isLoaded:true,didJustFinish:true})
  assert.equal((await playing).ok,true);assert.equal(events(f,'player-release').length,1)
  r.value.release();r.value.release();assert.equal(events(f,'delete').length,1)
})
test('iOS 授权提示导致 inactive 时不提前开麦，回 active 才录；原生限时自然结束',async()=>{
  const f=fixture('ios'),grant=defer(); f.setPermissions({granted:false,canAskAgain:true},()=>grant.pending)
  const r=f.audio.record({maxDurationMs:15_000});await tick()
  f.setState('inactive');grant.resolve({granted:true});await tick()
  assert.deepEqual(events(f,'start'),[])
  f.setState('active');await tick();assert.equal(events(f,'start').length,1)
  f.recordDone();const result=await r;assert.equal(result.ok,true);result.value.release()
  assert.deepEqual(events(f,'prompt'),['prompt']);assert.equal(events(f,'stop').length,0)
})
test('用户拒绝以及系统设置禁止重复请求，均不创建录音器',async()=>{
  for(const canAskAgain of [true,false]){
    const f=fixture();f.setPermissions({granted:false,canAskAgain},async()=>({granted:false}))
    assert.equal((await f.audio.record()).reason,'permission_denied')
    assert.equal(events(f,'prompt').length,Number(canAskAgain));assert.equal(events(f,'new').length,0)
    assert.equal(f.watchers.size,0)
  }
})
test('权限中取消，旧锁不允许二次弹窗；迟到的允许不会录音',async()=>{
  const f=fixture(),grant=defer();f.setPermissions({granted:false,canAskAgain:true},()=>grant.pending)
  const r=f.audio.record();await tick();f.audio.cancelRecording();assert.equal((await r).reason,'cancelled')
  assert.equal((await f.audio.record()).reason,'unavailable')
  grant.resolve({granted:true});await tick()
  assert.equal(events(f,'start').length,0);assert.equal(events(f,'new').length,0)
  f.setPermissions({granted:true});const next=f.audio.record();await tick();f.recordDone()
  assert.equal((await next).ok,true);assert.equal(events(f,'prompt').length,1)
})
test('准备期取消，迟到准备只释放临时实例，未启动也无成品',async()=>{
  const f=fixture(),prep=defer();f.setPrepare(()=>prep.pending)
  const r=f.audio.record();await tick();f.audio.cancelRecording()
  assert.equal((await r).reason,'cancelled')
  prep.resolve();await tick()
  assert.equal(events(f,'start').length,0)
  assert.equal(events(f,'recorder-release').length,1)
  assert.equal(f.mode,false)
})
test('后台或 native media services reset 取消当前原生录音，删除本实例生成缓存',async()=>{
  for(const app of [true,false]){
    const f=fixture();const r=f.audio.record();await tick()
    if(app)f.setState('background')
    else f.recordDone({isFinished:false,mediaServicesDidReset:true})
    const result=await r;assert.equal(result.reason,'cancelled');assert.equal(f.mode,false)
    assert.equal(events(f,'stop').length,1);assert.equal(events(f,'delete').length,1)
    assert.equal(events(f,'recorder-release').length,1)
  }
})
test('损坏的、空文件及不属于录音器的 URI 均不当成功，不访问其他缓存',async()=>{
  for(const scenario of ['error','empty','wrong-uri','outside-cache','escaped']){
    const f=fixture();let data={}
    if(scenario==='error')data={hasError:true}
    if(scenario==='empty')f.sizes.set(clip(),0)
    if(scenario==='wrong-uri')data={url:'file:///private/different.m4a'}
    if(scenario==='outside-cache')f.setPath('file:///arbitrary/recording-deadbeef-2222-3333-4444-555555555555.m4a')
    if(scenario==='escaped')f.setPath(cache+'/Audio/../recording-deadbeef-2222-3333-4444-555555555555.m4a')
    const r=f.audio.record();await tick();f.recordDone(data)
    assert.equal((await r).reason,'execution_failed',scenario)
    assert.equal(events(f,'delete').length,scenario==='outside-cache'||scenario==='escaped'?0:1)
    assert.equal(events(f,'recorder-release').length,1)
  }
})
test('播放器主动停止、后台与编码错误都释放原生对象，错误不泄露用户路径',async()=>{
  for(const scenario of ['stop','hidden','error']){
    const f=fixture();const p=f.audio.play('local-fixture.m4a')
    if(scenario==='stop')f.audio.stopPlayback()
    if(scenario==='hidden')f.setState('background')
    if(scenario==='error')f.event({error:'private-file-url'})
    const result=await p;assert.equal(result.reason,scenario==='error'?'execution_failed':'cancelled')
    assert.ok(!JSON.stringify(result).includes('private-file-url'));assert.equal(f.watchers.size,0)
    assert.equal(events(f,'player-release').length,1)
  }
})

test('Expo 真实暂停和继续调用、校准前相对电平和终态事件',async()=>{
  const f=fixture(); const pending=f.audio.record();await tick()
  assert.deepEqual(f.audio.getVolumeLevel(),{ok:true,value:.5})
  assert.equal((await f.audio.pauseRecording()).ok,true)
  assert.equal(f.audio.getVolumeLevel().reason,'unavailable')
  assert.equal((await f.audio.resumeRecording()).ok,true)
  assert.equal(events(f,'pause').length,1)
  assert.equal(events(f,'start')[1][1],undefined)
  f.audio.stopRecording();await tick();f.recordDone()
  const result=await pending;assert.equal(result.ok,true);result.value.release()
})
