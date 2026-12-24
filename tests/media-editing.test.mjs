import assert from 'node:assert/strict'
import test from 'node:test'
import {video, createVideoEditor, setMediaEditor, waveform, readWaveform} from '../src/media/editor/index.ts'
import {wechatMedia} from '../src/media/editor/weapp.ts'
import {nativeMedia} from '../src/media/editor/native.ts'

test('波形保留反相通道和最后一个样本；不修改输入',()=>{
  const a=[-.5,1,.5],b=[.5,-1,-.75],r=waveform([a,b],2)
  assert.equal(r.ok,true);assert.deepEqual([...r.value.min],[-.5,-1]);assert.deepEqual([...r.value.max],[.5,1])
  assert.ok(Math.abs(r.value.rms[1]-Math.sqrt((1+.25+1+.5625)/4))<1e-6);assert.deepEqual(a,[-.5,1,.5])
  assert.equal(waveform([[.2]],999).value.min.length,1)
  for(const bad of [()=>waveform([],2),()=>waveform([[0],[0,1]],2),()=>waveform([[NaN]],2),()=>waveform([[0]],0)])assert.equal(bad().ok,false)
})
test('文件解码不将用户数组分离；取消不启动解码',async()=>{
  const bytes=Uint8Array.of(1,2).buffer
  let n=0; const decoder={async decodeAudioData(b){n++;assert.notEqual(b,bytes);return {numberOfChannels:1,getChannelData:()=>[.25,-.75]}}}
  assert.equal((await readWaveform(bytes,{decoder,bins:2})).value.min[1],-.75)
  const c=new AbortController();c.abort();assert.equal((await readWaveform(bytes,{decoder,signal:c.signal})).reason,'cancelled')
  assert.equal(n,1)
})
test('统一入口及参数：不支持不会返回原片、不把精准裁剪交给交互界面',async()=>{
  const calls=[]; const api={compressVideo:o=>{calls.push(o);o.success({tempFilePath:'wxfile://tmp/out.mp4'})},openVideoEditor:o=>{calls.push(o);o.success({tempFilePath:'wxfile://tmp/user-edited.mp4'})}}
  const remove=setMediaEditor(wechatMedia(api)), src='wxfile://tmp/in.mp4'
  try {assert.equal((await video.trim(src,400,200)).reason,'unavailable')
    assert.equal((await video.crop(src,{x:0,y:0,width:0,height:2})).reason,'unavailable')
    assert.equal((await video.trim(src,100,300)).reason,'unsupported');assert.equal(calls.length,0)
    assert.equal((await video.compress(src,'high')).value.uri,'wxfile://tmp/out.mp4');assert.equal(calls[0].quality,'high')
    assert.equal((await video.openEditor(src)).value.uri,'wxfile://tmp/user-edited.mp4')
    assert.equal((await video.compress('https://untrusted.example/file.mp4')).reason,'unavailable')
    assert.equal((await video.compress('//untrusted.example/file.mp4')).reason,'unavailable')
  }finally{remove()}
})
test('微信：系统取消、空输出及返回原文件均不包装成功',async()=>{
  const src='wxfile://tmp/video.mp4'
  for(const [answer,reason] of [[o=>o.fail({errMsg:'edit:fail cancel'}),'cancelled'],[o=>o.success({}),'execution_failed'],[o=>o.success({tempFilePath:src}),'execution_failed']]){
    const e=createVideoEditor(()=>wechatMedia({openVideoEditor:answer}))
    assert.equal((await e.openEditor(src)).reason,reason)
  }
  const abort=new AbortController();let late;const e=createVideoEditor(()=>wechatMedia({compressVideo:o=>late=o}))
  const pending=e.compress(src,'medium',{signal:abort.signal});abort.abort();assert.equal((await pending).reason,'cancelled');late.success({tempFilePath:'wxfile://tmp/late.mp4'})
})
test('微信：逐帧小程序接口使用毫秒、复制帧数据且正常或异常都释放',async()=>{
  let stopped=0,removed=0,seeked=-1
  const bytes=Uint8Array.of(12,34,56,255);let next=()=>({width:1,height:1,data:bytes.buffer})
  const sdk={createVideoDecoder:()=>({start(o){assert.equal(o.abortAudio,true)},seek(t){seeked=t},getFrameData:()=>next(),stop(){stopped++},remove(){removed++}})}
  const e=createVideoEditor(()=>wechatMedia(sdk)),src='wxfile://tmp/a'
  const r=await e.frame(src,120);assert.equal(seeked,120);assert.deepEqual([...r.value.data],[12,34,56,255]);bytes[0]=0;assert.equal(r.value.data[0],12)
  next=()=>({width:20,height:3,data:bytes.buffer});assert.equal((await e.frame(src,0)).reason,'execution_failed');assert.equal(removed,2);assert.equal(stopped,2)
})
test('原生精确时间、方向像素、音轨策略、回收均委派 SDK',async()=>{
  const ops=[],dels=[],ui=[];let disposed=0
  const sdk={createExport(src,o,progress){ops.push(o);progress({fraction:.3});progress({fraction:.2});return {result:async()=>({outputUri:'file:///cache/generated.mp4'}),cancel(){},dispose(){disposed++}}},
    extractThumbnails:async(src,o)=>({thumbnails:[{outputUri:'file:///cache/still.jpg',width:40,height:32,actualTimeMs:o.timesMs[0]-2}]}),async deleteGeneratedFile(uri){dels.push(uri);return true}}
  const e=createVideoEditor(()=>nativeMedia(sdk)),src='file:///input.mp4',crop={x:4,y:5,width:40,height:32}
  const r=await e.edit(src,{range:{startMs:200,endMs:700},crop,quality:'medium',mute:true},{onProgress:n=>ui.push(n)})
  assert.equal(r.ok,true);assert.deepEqual(ops[0],{trim:{startMs:200,endMs:700},trimMode:'accurate',geometry:{crop},preset:'balanced',audio:'mute'});assert.deepEqual(ui,[.3,1])
  await Promise.all([r.value.release(),r.value.release()]);assert.equal(disposed,1)
  const frame=await e.frame(src,400);assert.equal(frame.value.actualTimeMs,398);await frame.value.file.release();assert.deepEqual(dels,['file:///cache/generated.mp4','file:///cache/still.jpg'])
})
test('原生取消原生任务并回收迟到输出，绝不删除输入',async()=>{
  let done;let cancelled=0;const deleted=[]
  const e=createVideoEditor(()=>nativeMedia({createExport(){return {result:()=>new Promise(r=>done=r),cancel(){cancelled++}}},
    deleteGeneratedFile:async p=>deleted.push(p)})), c=new AbortController(),src='file:///input'
  const pending=e.compress(src,'low',{signal:c.signal});c.abort();done({outputUri:'file:///late-file'});assert.equal((await pending).reason,'cancelled')
  assert.deepEqual(deleted,['file:///late-file']);assert.equal(cancelled,1)
  const bad=createVideoEditor(()=>nativeMedia({createExport(){return {result:async()=>({outputUri:src})}},deleteGeneratedFile:async()=>assert.fail()}))
  assert.equal((await bad.compress(src)).reason,'execution_failed')
})

test('嵌套媒体宿主按注册顺序恢复，旧卸载不会删除新绑定',async()=>{
  const src='wxfile://tmp/a',a=()=>wechatMedia({compressVideo:o=>o.success({tempFilePath:'wxfile://tmp/first'})}),b=()=>wechatMedia({compressVideo:o=>o.success({tempFilePath:'wxfile://tmp/second'})})
  const first=setMediaEditor(a()),second=setMediaEditor(b())
  try{assert.equal((await video.compress(src)).value.uri,'wxfile://tmp/second');second();assert.equal((await video.compress(src)).value.uri,'wxfile://tmp/first')
    const third=setMediaEditor(b());first();assert.equal((await video.compress(src)).value.uri,'wxfile://tmp/second');third()
  }finally{first();second()}
})
