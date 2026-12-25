import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
import {RTCPeerConnection,MediaStream,MediaStreamTrack,RtpPacket,RtpHeader} from 'werift'
import {createRequire} from 'node:module'
const {nearby,configureNativeChat,configureNativeCall}=await import(createRequire(new URL('../../package.json',import.meta.url)).resolve('sindremobile/connect'))

// 走真实的两端 ICE/DTLS/SRTP 和公共 nearby.call；只用回环地址及不播放的测试字节，不打开任何真实设备。
const all=[],owned=[],events=[]
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}}
configureNativeChat({available:()=>true,createConnection:config=>{
  assert.deepEqual(config.iceServers,[])
  const pc=new RTCPeerConnection({...config,iceAdditionalHostAddresses:['127.0.0.1'],
    iceInterfaceAddresses:{udp4:'127.0.0.1'},iceUseIpv4:true,iceUseIpv6:false})
  all.push(pc);return pc
},sha256:bytes=>crypto.subtle.digest('SHA-256',bytes)})
let pending
async function capture(kinds){
  const s=new MediaStream(kinds.map(kind=>new MediaStreamTrack({kind})));owned.push(s)
  if(pending){pending.reached.resolve();await pending.permission.promise}
  return s
}
configureNativeCall({available:()=>true,foreground:()=>true,onBackground:()=>()=>{},createStream:tracks=>new MediaStream(tracks),
  captureUser:({audio,video})=>{assert.equal(audio,true);return capture(video?['audio','video']:['audio'])},
  captureDisplay:()=>capture(['video'])})
const active=[]
async function pair(mode,approve=true){
  const offer=deferred(),answer=deferred(),codes=[]
  const left=nearby.call({mode,timeoutMs:12000,exchange:v=>{offer.resolve(v);return answer.promise},
    confirm:d=>{codes.push(d);return true}})
  const invite=await Promise.race([offer.promise,left.then(v=>{throw Error('no offer: '+v.reason)})])
  assert.ok(invite.startsWith('sindre-call/1 '+mode+' '))
  const unexpected=()=>{throw Error('unexpected exchange')}
  assert.equal((await nearby.chat({invite,confirm:()=>true,exchange:unexpected})).reason,'execution_failed')
  assert.equal((await nearby.call({mode:mode==='audio'?'video':'audio',invite,confirm:()=>true,exchange:unexpected})).reason,'execution_failed')
  const right=nearby.call({mode,invite,timeoutMs:12000,exchange:v=>answer.resolve(v),confirm:d=>{codes.push(d);return approve}})
  const results=await Promise.all([left,right])
  if(!approve){assert.equal(results[1].reason,'permission_denied');assert.equal(results[0].ok,false);return}
  assert.deepEqual(results.map(r=>r.ok?'ok':r.reason),['ok','ok'])
  assert.equal(codes.length,2);assert.equal(codes[0].code,codes[1].code);assert.deepEqual(codes.map(c=>c.role).sort(),['caller','guest'])
  const sessions=results.map(r=>r.value);active.push(...sessions);return sessions
}
async function transit(from,to,marker){
  const sent=from.getTracks(),recv=to.getTracks(),seen=new Set(),unbind=[]
  for(const t of recv)unbind.push(t.onReceiveRtp.subscribe(p=>{if(p.payload[3]===marker)seen.add(t.kind)}).unSubscribe)
  try{
    for(let n=1;n<=100&&seen.size<sent.length;n++){
      for(const t of sent)t.writeRtp(new RtpPacket(new RtpHeader({sequenceNumber:n,timestamp:n*960,ssrc:42,payloadType:96,marker:true}),
        Buffer.from([0x10,0,0,marker,0,0])))
      await sleep(20)
    }
    assert.deepEqual([...seen].sort(),sent.map(t=>t.kind).sort(),'远端应收到每种轨道的 RTP 标志')
  }finally{unbind.forEach(f=>f())}
}
try{
  await pair('audio',false);assert.equal(owned.length,0)
  for(const mode of ['audio','video','screen']){
    const before=owned.length,[a,b]=await pair(mode);assert.equal(owned.length,before)
    assert.equal((await a.start()).ok,true);assert.equal((await b.start()).ok,true)
    assert.equal(owned.length-before,mode==='screen'?1:2)
    await transit(owned[before],b.remoteStream,11)
    if(mode!=='screen')await transit(owned[before+1],a.remoteStream,22)
    else{assert.equal(a.remoteStream,null);assert.equal(b.state,'viewing')}
    b.stop()
    for(let i=0;i<100&&a.state!=='closed';i++)await sleep(20)
    assert.equal(a.state,'closed');assert.ok(owned.flatMap(s=>s.getTracks()).every(t=>t.readyState==='ended'))
    events.push(mode)
  }
  const [a,b]=await pair('audio');pending={permission:deferred(),reached:deferred()}
  const starting=a.start();await pending.reached.promise;a.stop()
  assert.equal((await starting).reason,'cancelled');pending.permission.resolve();await sleep(30)
  assert.equal(owned.at(-1).getTracks()[0].readyState,'ended');b.stop()
  console.log('公共 nearby.call：'+events.join('/')+' 三种模式均收到合成 RTP 标志；双向音视频、一方只接收屏幕。拒绝零采集、结束后双端释放、取消后返回的轨道已释放。两端仅 127.0.0.1，非浏览器解码、非手机。')
}finally{pending?.permission.resolve();active.forEach(s=>s.stop());await Promise.allSettled(all.map(pc=>pc.close()));configureNativeCall(undefined)}
