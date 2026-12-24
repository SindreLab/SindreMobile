import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAudio, mediaReason } from '../src/media/audio/session.ts'
import { wechatAudio } from '../src/media/audio/weapp.ts'

function wxFixture() {
  const log = []; const events = {}, playback = {}; const hide = new Set()
  const manager = {
    onPause: fn=>events.pause=fn,onResume:fn=>events.resume=fn,pause:()=>log.push('pause'),resume:()=>log.push('resume'),
    onStart: fn => { log.push('bind'); events.start = fn }, onStop: fn => { events.stop = fn },
    onError: fn => { events.error = fn }, onInterruptionBegin: fn => { events.interrupt = fn },
    start: options => { log.push(['record', options]) }, stop: () => log.push('stop'),
  }
  const ctx = { src: '', onEnded: fn => { playback.end = fn }, onStop: fn => { playback.stop = fn },
    onError: fn => { playback.error = fn }, play: () => log.push('play'), destroy: () => log.push('destroy') }
  const host = { getRecorderManager: () => manager, createInnerAudioContext: () => ctx,
    onAppHide: fn => hide.add(fn), offAppHide: fn => hide.delete(fn) }
  return { log, events, hide, manager, playback, audio: createAudio(wechatAudio(host)) }
}
const info = () => ({ tempFilePath: 'wxfile://synthetic.mp3', fileSize: 448 })

test('导入构造、非法时长和空地址不请求设备', async () => {
  const { audio, log } = wxFixture()
  for (const n of [-1,0,600001,NaN,Infinity,1.1]) assert.equal((await audio.record({maxDurationMs:n})).reason,'unavailable')
  assert.equal((await audio.play(' ')).reason,'unavailable'); assert.deepEqual(log,[])
})
test('微信正常录制：合法参数、逐会话确认、停止与临时资源、重复调用不叠加监听', async () => {
  const { audio, log, events, hide } = wxFixture()
  for (let i=0; i<3; i++) {
    let ready = false
    const pending = audio.record({ maxDurationMs:30000, onStart(){ ready = true } })
    assert.equal(ready,false); assert.equal((await audio.record()).reason,'unavailable')
    events.start(); assert.equal(ready,true); assert.equal(hide.size,1)
    audio.stopRecording(); audio.stopRecording()
    events.stop(info()); const r = await pending
    assert.equal(r.ok,true); assert.equal(r.value.uri,info().tempFilePath); r.value.release(); r.value.release()
    assert.equal(hide.size,0)
  }
  assert.equal(log.filter(x=>x==='bind').length,1)
  assert.equal(log.filter(x=>x==='stop').length,3)
  assert.deepEqual(log.filter(Array.isArray)[0],['record',{duration:30000,format:'mp3',numberOfChannels:1}])
})
test('授权中取消：迟到的 onStart 必须立即停止，旧 onStop 前不占用新会话',async () => {
  const { audio, log, events } = wxFixture()
  let starts=0
  const first=audio.record({onStart(){starts++}}); audio.cancelRecording()
  assert.equal((await first).reason,'cancelled')
  assert.equal((await audio.record()).reason,'unavailable')
  events.start(); assert.equal(starts,0); assert.equal(log.at(-1),'stop')
  events.stop(info())
  const next=audio.record(); events.start(); events.stop(info())
  assert.equal((await next).ok,true)
})
test('应用退后台和原生录音打断都会丢弃录音并解绑', async () => {
  for(const byHide of [true,false]){
    const {audio,events,hide}=wxFixture(); const pending=audio.record(); events.start()
    if(byHide) for(const fn of [...hide]) fn()
    else events.interrupt()
    events.stop(info()); assert.equal((await pending).reason,'cancelled'); assert.equal(hide.size,0)
  }
})
test('空文件、未启动就停止以及麦克风权限拒绝不会伪造成功',async () => {
  const {audio,events}=wxFixture()
  let pending=audio.record(); events.start();events.stop({...info(),fileSize:0}); assert.equal((await pending).reason,'execution_failed')
  pending=audio.record(); events.stop(info()); assert.equal((await pending).reason,'execution_failed')
  pending=audio.record();events.error({errMsg:'operateRecorder:fail auth deny'});assert.equal((await pending).reason,'permission_denied')
})
test('音频区分自然结束、显式停止、失败；原生上下文都销毁',async()=>{
  const {audio,playback,log,hide}=wxFixture()
  const first=audio.play('synthetic.mp3'); assert.equal((await audio.play('other')).reason,'unavailable')
  playback.end(); assert.deepEqual(await first,{ok:true,value:undefined})
  const cancelled=audio.play('synthetic.mp3');audio.stopPlayback();assert.equal((await cancelled).reason,'cancelled')
  const failed=audio.play('synthetic.mp3');playback.error({errMsg:'private clip detail'});assert.equal((await failed).reason,'execution_failed')
  assert.equal(log.filter(item=>item==='destroy').length,3);assert.equal(hide.size,0)
})
test('宿主不具备媒体 API 返回 unsupported，不影响其他代码',async()=>{
  const audio=createAudio(wechatAudio({}))
  assert.equal((await audio.record()).reason,'unsupported');assert.equal((await audio.play('test')).reason,'unsupported')
})
test('浏览器错误类型不泄露设备或地址，权限与取消、未找到设备区分',()=>{
  for(const [name, expected] of Object.entries({NotAllowedError:'permission_denied',NotFoundError:'unavailable',
    AbortError:'cancelled',NotSupportedError:'unsupported',NotReadableError:'unavailable',UnknownError:'execution_failed'}))
    assert.equal(mediaReason({ name, message:'private-device-name' }),expected)
})

test('微信暂停继续必须等待原生回调，不能从压缩 MP3 虚构相对电平',async()=>{
  const {audio,events,log}=wxFixture(), pending=audio.record()
  events.start();let completed=false
  const pause=audio.pauseRecording().then(r=>{completed=true;return r})
  await Promise.resolve();assert.equal(completed,false);assert.equal(log.at(-1),'pause')
  events.pause();assert.equal((await pause).ok,true)
  const resume=audio.resumeRecording();events.resume();assert.equal((await resume).ok,true)
  assert.equal(log.at(-1),'resume');assert.equal(audio.getVolumeLevel().reason,'unsupported')
  audio.stopRecording();events.stop(info());assert.equal((await pending).ok,true)
})
test('指定 AbortSignal 只取消自己发起的录音，不能抢占原有会话',async()=>{
  const {audio,events}=wxFixture(), signal=new AbortController(),other=new AbortController()
  const pending=audio.record({signal:signal.signal});events.start()
  assert.equal((await audio.record({signal:other.signal})).reason,'unavailable')
  other.abort();signal.abort();events.stop(info());assert.equal((await pending).reason,'cancelled')
})
