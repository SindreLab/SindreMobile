// 本地开发自检：真实浏览器和视频编解码器，使用无声合成色块与仓库既有的自检音轨，不读取用户素材。
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright-core'
const root=fileURLToPath(new URL('../',import.meta.url)), dir=await mkdtemp(join(tmpdir(),'sindre-media-edit-'))
const run=(cmd,args)=>{const p=spawnSync(cmd,args,{encoding:'utf8'});if(p.status!==0)throw new Error(cmd+': '+(p.stderr||p.error||p.signal||p.status));return p.stdout}
run('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=128x84:rate=12','-t','2','-an','-c:v','libvpx-vp9','-threads','2','-y',join(dir,'source.webm')])
run('ffmpeg',['-hide_banner','-loglevel','error','-i',join(dir,'source.webm'),'-i',join(root,'examples/media/check.mp4'),'-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','libopus','-shortest','-y',join(dir,'with-audio.webm')])
run(process.execPath,[join(root,'qa/media-editor-bundle.mjs'),'web',dir])
const input=await readFile(join(dir,'source.webm')),hash=createHash('sha256').update(input).digest('hex')
const server=createServer(async(q,r)=>{if(q.url==='/editor.js')r.writeHead(200,{'content-type':'text/javascript'}).end(await readFile(join(dir,'editor.js')))
  else if(q.url==='/with-audio.webm')r.writeHead(200,{'content-type':'video/webm'}).end(await readFile(join(dir,'with-audio.webm')))
  else if(q.url==='/source.webm')r.writeHead(200,{'content-type':'video/webm'}).end(input)
  else r.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><title>Local media development check</title>')})
server.listen(0,'127.0.0.1');await once(server,'listening')
let browser
try{
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,args:['--mute-audio']})
  const page=await browser.newPage(),errors=[],external=[];const base='http://127.0.0.1:'+server.address().port
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith(base)&&!r.url().startsWith('blob:'))external.push(r.url())})
  await page.goto(base)
  const stats=await page.evaluate(async()=>{
    const {video,readWaveform}=await import('/editor.js'),inBlob=await (await fetch('/source.webm')).blob()
    const ok=r=>{if(!r.ok)throw new Error(r.reason+': '+r.message);return r.value}
    const frame=ok(await video.frame(inBlob,500));const png=await createImageBitmap(frame.file.blob)
    const frameSize=[png.width,png.height];png.close();await frame.file.release()
    const bounds=(await video.crop(inBlob,{x:90,y:0,width:60,height:20})).reason
    const limit=(await video.trim(inBlob,0,4000)).reason
    const ctrl=new AbortController();ctrl.abort();const abort=(await video.trim(inBlob,0,500,{signal:ctrl.signal})).reason
    const original=Array.from(new Uint8Array(await inBlob.arrayBuffer()))
    const p=[],out=ok(await video.edit(inBlob,{range:{startMs:500,endMs:1500},crop:{x:16,y:8,width:64,height:48},quality:'medium'},{onProgress:n=>p.push(n)}))
    const clip=Array.from(new Uint8Array(await out.blob.arrayBuffer()));await out.release();await out.release()
    const more={};let trimmedBytes
    for(const [k,task] of [['trim',()=>video.trim(inBlob,250,1500)],['crop',()=>video.crop(inBlob,{x:8,y:0,width:48,height:32})],['compress',()=>video.compress(inBlob,'low')]]){
      const result=ok(await task());more[k]=result.blob.size;if(k==='trim')trimmedBytes=Array.from(new Uint8Array(await result.blob.arrayBuffer()));await result.release()
    }
    const av=await(await fetch('/with-audio.webm')).blob()
    const bars=ok(await readWaveform(await av.arrayBuffer(),{bins:64}))
    if(bars.rms.length!==64||Math.max(...bars.rms)<.01)throw new Error('原音轨波形未正确解析')
    const aud=ok(await video.crop(av,{x:0,y:0,width:64,height:48})),mut=ok(await video.edit(av,{mute:true}))
    const avBytes=Array.from(new Uint8Array(await aud.blob.arrayBuffer())),muted=Array.from(new Uint8Array(await mut.blob.arrayBuffer()))
    await Promise.all([aud.release(),mut.release()])
    return {original,clip,avBytes,muted,trimmedBytes,decodedBars:bars.rms.length,frameSize,bounds,limit,abort,more,p,mime:out.blob.type}
  })
  const bytes=Buffer.from(stats.clip);await writeFile(join(dir,'edited.webm'),bytes)
  const {clip,original,avBytes,muted,trimmedBytes,...plain}=stats
  await writeFile(join(dir,'retained.webm'),Buffer.from(avBytes));await writeFile(join(dir,'muted.webm'),Buffer.from(muted))
  const tracks=file=>JSON.parse(run('ffprobe',['-v','error','-show_entries','stream=codec_type','-of','json',join(dir,file)])).streams.map(s=>s.codec_type)
  assert.deepEqual(tracks('retained.webm'),['video','audio']);assert.deepEqual(tracks('muted.webm'),['video'])
  // 无剪时也可能按浏览器容器能力重编码 Opus；检查的是内容和时长，不宣称压缩包逐字节相同。
  const pcm=file=>{const p=spawnSync('ffmpeg',['-v','error','-i',join(dir,file),'-map','0:a:0','-ar','16000','-ac','1','-f','f32le','-']);assert.equal(p.status,0);return new Float32Array(p.stdout.buffer.slice(p.stdout.byteOffset,p.stdout.byteOffset+p.stdout.length))}
  const ref=pcm('with-audio.webm'),received=pcm('retained.webm');assert.ok(Math.abs(ref.length-received.length)<.03*16000)
  let corr=-1;for(let delay=-400;delay<=400;delay++){let aa=0,bb=0,ab=0;for(let i=1000;i<Math.min(ref.length,received.length)-1000;i+=6){const a=ref[i],b=received[i+delay];aa+=a*a;bb+=b*b;ab+=a*b}corr=Math.max(corr,ab/Math.sqrt(aa*bb))}
  assert.ok(corr>.96,'原音轨相关程度不足：'+corr)
  await writeFile(join(dir,'trim-alone.webm'),Buffer.from(trimmedBytes))
  const trimDuration=Number(JSON.parse(run('ffprobe',['-v','error','-show_format','-of','json',join(dir,'trim-alone.webm')])).format.duration)
  assert.ok(Math.abs(trimDuration-1.25)<.09,JSON.stringify({trimDuration}))

  assert.equal(createHash('sha256').update(Buffer.from(original)).digest('hex'),hash);assert.notDeepEqual(input,bytes)
  assert.deepEqual(plain.frameSize,[128,84]);assert.equal(plain.bounds,'unavailable');assert.equal(plain.limit,'unavailable');assert.equal(plain.abort,'cancelled')
  const probe=JSON.parse(run('ffprobe',['-v','error','-show_streams','-show_format','-of','json',join(dir,'edited.webm')]))
  assert.equal(probe.streams.length,1);assert.equal(probe.streams[0].width,64);assert.equal(probe.streams[0].height,48)
  assert.ok(Math.abs(Number(probe.format.duration)-1)<0.1);assert.deepEqual(errors,[]);assert.deepEqual(external,[])
  assert.ok(Object.values(plain.more).every(n=>n>100));assert.ok(plain.p.every((v,i)=>i===0||v>=plain.p[i-1]))
  console.log(JSON.stringify({browser:browser.version(),sourceBytes:input.length,sourceSha256:hash,exportedBytes:bytes.length,width:64,height:48,
    durationSec:Number(probe.format.duration),frameSize:plain.frameSize,individualExports:plain.more,clipMime:plain.mime,networkOutsideLoopback:external.length,pageErrors:errors.length,audioCorrelation:Number(corr.toFixed(4)),trimDuration,decodedWaveformBars:plain.decodedBars,sourceAudioPreserved:true,muteRemovesTrack:true}))
}finally{await browser?.close();server.closeAllConnections();await new Promise(done=>server.close(done))}
