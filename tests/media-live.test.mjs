import test from 'node:test'
import assert from 'node:assert/strict'
import {openExpoCamera,openWeChatCamera,openWebCamera} from '../src/media/editor/live.ts'

test('无 DOM 的通用入口可导入，不会试图访问设备',async()=>{
  const r=await openWebCamera(null);assert.equal(r.ok,false)
  const c=new AbortController();c.abort();assert.equal((await openExpoCamera({resumePreview(){assert.fail()}},()=>{},{signal:c.signal})).reason,'cancelled')
})
test('原生只预览；拒绝未提供的逐帧功能，不猜测摄像头授权',async()=>{
  let resumed=0,paused=0,removed=0;const v={async resumePreview(){resumed++},async pausePreview(){paused++}}
  assert.equal((await openExpoCamera(v,()=>{}, {onFrame:()=>{}})).reason,'unsupported');assert.equal(resumed,0)
  const r=await openExpoCamera(v,()=>removed++);assert.equal(r.ok,true);assert.equal(resumed,1);r.value.stop();r.value.stop();assert.deepEqual([paused,removed],[1,1])
})
test('原生录制单任务、显式停止、取消迟到结果并回收',async()=>{
  let settle,stop=0,unmount=0;const seen=[]
  const v={async resumePreview(){},async pausePreview(){},recordAsync(o){assert.ok(o.maxDuration<=60);return new Promise(r=>settle=r)},stopRecording(){stop++}}
  const s=(await openExpoCamera(v,()=>unmount++,{releaseFile:async uri=>seen.push(uri)})).value
  const a=s.record(10);assert.equal((await s.record(2)).reason,'unavailable');s.stopRecording();settle({uri:'file:///tmp/1.mp4'});const clip=(await a).value
  await clip.release();await clip.release()
  const b=s.record(5);s.stop();assert.equal((await b).reason,'cancelled');settle({uri:'file:///tmp/2.mp4'});await new Promise(r=>setTimeout(r,0))
  assert.deepEqual(seen,['file:///tmp/1.mp4','file:///tmp/2.mp4']);assert.equal(stop,2);assert.equal(unmount,1)
})
test('微信实时帧与异步处理背压；中止后停止订阅并要求卸载相机',async()=>{
  let cb,removed=0,stopped=0,release;const received=[]
  const c=new AbortController(),context={onCameraFrame(fn){cb=fn;return {start:o=>o.success({}),stop:()=>stopped++}}}
  const s=(await openWeChatCamera(context,()=>removed++,{signal:c.signal,maxFps:30,onFrame:f=>{received.push(f);return new Promise(r=>release=r)}})).value
  const bytes=Uint8Array.of(21,22,23,255),frame={width:1,height:1,data:bytes.buffer}
  cb(frame);bytes[0]=0;for(let i=0;i<5;i++)cb(frame);assert.equal(received.length,1);assert.equal(received[0].rgba[0],21);release()
  c.abort();cb(frame);s.stop();assert.equal(s.closed,true);assert.deepEqual([stopped,removed],[1,1])
})
test('微信异步相机启动前点停止、平台录制时长上限，保持正确文件',async()=>{
  let begin,end,unmount=0;const context={onCameraFrame(){throw Error('未要求帧，不应订阅')},startRecord:o=>begin=o,stopRecord:o=>end=o}
  const s=(await openWeChatCamera(context,()=>unmount++)).value;const a=s.record(5);s.stopRecording();assert.equal(end,undefined)
  begin.success({});end.success({tempVideoPath:'wxfile://clip'});assert.equal((await a).value.uri,'wxfile://clip')
  const b=s.record(60);begin.success({});begin.timeoutCallback({tempVideoPath:'wxfile://system-timeout'});assert.equal((await b).value.uri,'wxfile://system-timeout');s.stop();assert.equal(unmount,1)
})
test('等待微信监听启动时中止，不遗留监听或活动相机',async()=>{
  let late,stops=0,unmount=0, c=new AbortController()
  const p=openWeChatCamera({onCameraFrame:()=>({start(o){late=o},stop(){stops++}})},()=>unmount++,{onFrame:()=>{},signal:c.signal})
  c.abort();assert.equal((await p).reason,'cancelled');await new Promise(r=>setTimeout(r,0));assert.deepEqual([stops,unmount],[1,1]);late.success({})
})

test('微信帧订阅是可选的；无帧接口的可见相机仍可预览录制，纯预览不冒充录像',async()=>{
  let finish,unmounted=0
  const ctx={startRecord(o){o.success({})},stopRecord(o){finish=o.success}}
  const s=(await openWeChatCamera(ctx,()=>unmounted++)).value
  const recording=s.record(3);s.stopRecording();finish({tempVideoPath:'wxfile://preview-only-host.mp4'})
  assert.deepEqual((await recording).value.uri,'wxfile://preview-only-host.mp4')
  s.stop();assert.equal(unmounted,1)
  const p=(await openWeChatCamera({},()=>unmounted++)).value
  assert.equal((await p.record()).reason,'unsupported');p.stop()
  const r=await openWeChatCamera(ctx,()=>unmounted++,{onFrame:()=>assert.fail('不能伪造逐帧能力')})
  assert.equal(r.reason,'unsupported');assert.equal(unmounted,2)
})
test('Expo 不将单独的已挂载预览当成录像机；拒绝恢复和启动中止均只释放一次',async()=>{
  let resumed=0,paused=0,removed=0,resolve
  const unmount=()=>removed++
  const v={async resumePreview(){resumed++},async pausePreview(){paused++}}
  const p=await openExpoCamera(v,unmount)
  assert.equal(p.ok,true);assert.equal((await p.value.record()).reason,'unsupported');p.value.stop()
  const error=await openExpoCamera({...v,async resumePreview(){throw Object.assign(Error(),{name:'NotAllowedError'})}},unmount)
  assert.equal(error.reason,'permission_denied');assert.deepEqual([paused,removed],[2,2])
  const ctrl=new AbortController()
  const pending=openExpoCamera({...v,resumePreview:()=>new Promise(r=>resolve=r)},unmount,{signal:ctrl.signal})
  ctrl.abort();assert.equal((await pending).reason,'cancelled');assert.deepEqual([paused,removed],[3,3])
  resolve();await new Promise(r=>setImmediate(r));assert.deepEqual([paused,removed],[3,3]);assert.equal(resumed,1)
})
