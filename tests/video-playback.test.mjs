import {test} from 'node:test'
import assert from 'node:assert/strict'
import {video} from '../src/media/editor/index.ts'
import {setVideoPlaybackHost} from '../src/media/video/playback.ts'
test('可见播放宿主真实结束才成功、重复请求拒绝、取消清理',async()=>{
  let active,cleaned=0
  const unbind=setVideoPlaybackHost(req=>{active=req;return()=>cleaned++})
  const first=video.play('synthetic://checked-file')
  assert.equal((await video.play('other')).reason,'unavailable')
  active.ended();assert.equal((await first).ok,true)
  const second=video.play('synthetic://checked-file');video.stopPlayback()
  assert.equal((await second).reason,'cancelled');assert.equal(cleaned,2)
  const third=video.play('synthetic://checked-file');unbind()
  assert.equal((await third).reason,'cancelled');assert.equal(cleaned,3)
  assert.equal((await video.play('synthetic://checked-file')).reason,'unsupported')
})
test('指定取消信号和失败，不返回伪成功；旧宿主只清理自己的请求', async()=>{
  let a,b,cleaned=0
  const one=setVideoPlaybackHost(req=>{a=req;return()=>cleaned++})
  const first=video.play('synthetic://checked-file')
  const two=setVideoPlaybackHost(req=>{b=req;return()=>cleaned++})
  one();assert.equal((await first).reason,'cancelled')
  const abort=new AbortController(), second=video.play('synthetic://checked-file',{signal:abort.signal});abort.abort()
  assert.equal((await second).reason,'cancelled')
  const third=video.play('synthetic://checked-file');b.failed();assert.equal((await third).reason,'execution_failed')
  assert.equal(cleaned,3);two()
})
