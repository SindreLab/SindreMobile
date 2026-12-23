import assert from 'node:assert/strict'
import {RTCPeerConnection as NodePeer} from 'werift'
import {createRequire} from 'node:module'
const {nearby}=await import(createRequire(new URL('../../package.json',import.meta.url)).resolve('sindremobile/connect'))

const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done});return {promise,resolve}}
const bytes=(n,salt)=>Uint8Array.from({length:n},(_,i)=>(i*29+salt)%251)
const connections=[]
const createConnection=options=>{
  assert.deepEqual(options.iceServers,[])
  const pc=new NodePeer({...options, iceAdditionalHostAddresses:['127.0.0.1'],iceInterfaceAddresses:{udp4:'127.0.0.1'},iceUseIpv4:true,iceUseIpv6:false})
  connections.push(pc);return pc
}
const offer=deferred(),answer=deferred(),both=deferred(),submitted=[]
const confirm=async({code})=>{submitted.push(code);if(submitted.length===2)both.resolve(true);return both.promise}
const receivedA=[],receivedB=[],textsA=[],textsB=[]
let accepts=true
const active=[]
try {
  const start=nearby.chat({createConnection,timeoutMs:20000,exchange:async value=>{offer.resolve(value);return answer.promise},confirm,
    onText:t=>textsA.push(t),acceptFile:()=>true,onFile:x=>receivedA.push(x)})
  const incoming=await Promise.race([offer.promise,start.then(x=>{if(!x.ok)throw Error('invite: '+x.reason);return null})])
  const join=nearby.chat({createConnection,timeoutMs:20000,invite:incoming,exchange:value=>{answer.resolve(value)},confirm,
    onText:t=>textsB.push(t),acceptFile:()=>accepts,onFile:x=>receivedB.push(x)})
  const result=await Promise.all([start,join])
  assert.deepEqual(result.map(r=>r.ok?'ok':r.reason),['ok','ok'])
  const [a,b]=result.map(r=>r.value);active.push(a,b)
  assert.equal(submitted[0],submitted[1]);assert.match(submitted[0],/^[A-F\d]{4}( [A-F\d]{4}){3}$/)
  assert.equal((await a.sendText('离线单聊')).ok,true);assert.equal((await b.sendText('收到')).ok,true)
  assert.deepEqual(textsA,['收到']);assert.deepEqual(textsB,['离线单聊'])
  const ab=bytes(131089,3),ba=bytes(65553,9),p=[]
  assert.equal((await a.sendFile({name:'one.bin',bytes:ab},{confirm:()=>true,onProgress:x=>p.push(x)})).ok,true)
  assert.equal((await b.sendFile({name:'two.bin',bytes:ba},{confirm:()=>true})).ok,true)
  assert.deepEqual(receivedA[0].bytes,ba);assert.deepEqual(receivedB[0].bytes,ab);assert.equal(p.at(-1),ab.length)
  accepts=false
  assert.equal((await a.sendFile({name:'declined.bin',bytes:ab},{confirm:()=>true})).reason,'permission_denied')
  assert.equal(receivedB.length,1)
  console.log('两个独立 werift 0.29.4 WebRTC 对端仅绑定 127.0.0.1，经过公开 nearby.chat：一致核对码、双向文字回执、131089 和 65553 字节双向完整比对、对端拒绝零文件。未使用 STUN/TURN，不是两台设备。')
}finally{for(const peer of active)peer.close();await Promise.allSettled(connections.map(pc=>pc.close()))}
