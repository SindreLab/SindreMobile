import assert from 'node:assert/strict'
import {RTCPeerConnection as NodePeer} from 'werift'
import {createRequire} from 'node:module'
import {webcrypto} from 'node:crypto'
const {nearby,configureNativeChat}=await import(createRequire(new URL('../../package.json',import.meta.url)).resolve('sindremobile/connect'))

const exchangeQR=process.argv.includes('--qr')?async (value,role)=>(await import('./qr-roundtrip.mjs')).qrRoundTrip(nearby,value,role):async value=>value
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done});return {promise,resolve}}
const bytes=(n,salt)=>Uint8Array.from({length:n},(_,i)=>(i*29+salt)%251)
const connections=[]
const createConnection=options=>{
  assert.deepEqual(options.iceServers,[])
  const pc=new NodePeer({...options, iceAdditionalHostAddresses:['127.0.0.1'],iceInterfaceAddresses:{udp4:'127.0.0.1'},iceUseIpv4:true,iceUseIpv6:false})
  connections.push(pc);return pc
}
// 仅本进程模拟无 Web Crypto 的原生 JS 环境。底层仍是两个真实、仅回环的 WebRTC 端点。
const nativeHost=process.argv.includes('--native-host'),previousCrypto=Object.getOwnPropertyDescriptor(globalThis,'crypto')
let digests=0,localChannels=0
if(nativeHost){
  Object.defineProperty(globalThis,'crypto',{configurable:true,value:undefined})
  configureNativeChat({available:()=>true,createConnection:config=>{
    const pc=createConnection(config),create=pc.createDataChannel.bind(pc)
    pc.createDataChannel=(label,options)=>{
      assert.equal(options.negotiated,true);assert.equal(options.id,0);assert.equal(options.ordered,true)
      assert.equal(options.protocol,label);localChannels++
      const ch=create(label,options)
      // Android/iOS 向 JS 返回 -1，表示未指定重传/寿命限制；只改变 JS 报告值，底层按可靠通道发送。
      return new Proxy(ch,{get(target,key){if(key==='maxRetransmits'||key==='maxPacketLifeTime')return -1
        const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v}})
    };return pc
  },sha256:async b=>{digests++;return webcrypto.subtle.digest('SHA-256',b)}})
}
const connectionOptions=nativeHost?{}:{createConnection}
const offer=deferred(),answer=deferred(),both=deferred(),submitted=[]
const confirm=async({code})=>{submitted.push(code);if(submitted.length===2)both.resolve(true);return both.promise}
const receivedA=[],receivedB=[],textsA=[],textsB=[]
let accepts=true
const active=[]
try {
  const start=nearby.chat({...connectionOptions,timeoutMs:20000,exchange:async value=>{offer.resolve(await exchangeQR(value,'invite'));return answer.promise},confirm,
    onText:t=>textsA.push(t),acceptFile:()=>true,onFile:x=>receivedA.push(x)})
  const incoming=await Promise.race([offer.promise,start.then(x=>{if(!x.ok)throw Error('invite: '+x.reason);return null})])
  const join=nearby.chat({...connectionOptions,timeoutMs:20000,invite:incoming,exchange:async value=>{answer.resolve(await exchangeQR(value,'reply'))},confirm,
    onText:t=>textsB.push(t),acceptFile:()=>accepts,onFile:x=>receivedB.push(x)})
  const result=await Promise.all([start,join])
  assert.deepEqual(result.map(r=>r.ok?'ok':r.reason),['ok','ok'])
  const [a,b]=result.map(r=>r.value);active.push(a,b)
  assert.equal(submitted[0],submitted[1]);assert.match(submitted[0],/^[A-F\d]{4}( [A-F\d]{4}){3}$/)
  assert.equal((await a.sendText('离线单聊')).ok,true);assert.equal((await b.sendText('收到')).ok,true)
  assert.deepEqual(textsA,['收到']);assert.deepEqual(textsB,['离线单聊'])
  const ab=bytes(131089,3),ba=bytes(65553,9),p=[]
  if(process.argv.includes('--contact')){
    const cardB=await nearby.getContactCard('receiver-b'),cardA=await nearby.getContactCard('receiver-a')
    assert.ok(cardB.ok&&cardA.ok)
    const {decodeImages}=await import('./qr-roundtrip.mjs'),[actualQR]=decodeImages([cardB.value.imageUri])
    const approved=[]
    assert.equal((await nearby.scanSend({name:'one.bin',bytes:ab},{contacts:[{id:'receiver-b',name:'乙',peer:a}],
      read:async()=>({ok:true,value:actualQR}),confirm:m=>{approved.push(m);return true},onProgress:x=>p.push(x)})).ok,true)
    // 标准 NDEF Text 记录通过注入读头送入公开接口；没有使用实体 NFC 读写器。
    assert.equal((await nearby.touchSend({name:'two.bin',bytes:ba},{contacts:[{id:'receiver-a',name:'甲',peer:b}],
      read:async()=>({ok:true,value:[cardA.value.ndef]}),confirm:m=>{approved.push(m);return true}})).ok,true)
    assert.deepEqual(approved.map(x=>[x.name,x.file.name,x.file.size]),[['乙','one.bin',131089],['甲','two.bin',65553]])
    console.log('联系人：一方独立解码二维码像素，另一方读取注入的标准 NFC Text 记录，均提示真实目标/文件，走已配对的离线通道。')
  }else{
    assert.equal((await a.sendFile({name:'one.bin',bytes:ab},{confirm:()=>true,onProgress:x=>p.push(x)})).ok,true)
    assert.equal((await b.sendFile({name:'two.bin',bytes:ba},{confirm:()=>true})).ok,true)
  }
  assert.deepEqual(receivedA[0].bytes,ba);assert.deepEqual(receivedB[0].bytes,ab);assert.equal(p.at(-1),ab.length)
  if(process.argv.includes('--sharing')){
    const to={name:'测试乙',peer:a},before=receivedB.length
    const list=[0,1,2].map(n=>({name:'batch-'+n+'.bin',bytes:bytes(32001+n,n)}))
    const sent=await nearby.sendFiles(list,{to,confirm:m=>m.to==='测试乙'&&m.value.length===3})
    assert.equal(sent.value?.state,'delivered');assert.deepEqual(receivedB.slice(before),list)
    let readCount=0
    const shared=await nearby.shareClipboard({to,read:async()=>{readCount++;return {ok:true,value:'合成剪贴板文本'}},
      confirm:m=>m.to==='测试乙'&&m.value==='合成剪贴板文本'})
    assert.ok(shared.ok);assert.equal(readCount,1);assert.equal(textsB.at(-1),'合成剪贴板文本')
    console.log('同一份确认清单的 32001/32002/32003 字节已逐件回执、逐字节一致；合成剪贴板单次预览后送达。未读取系统真实剪贴板。')
  }
  const previousFileCount=receivedB.length;accepts=false
  assert.equal((await a.sendFile({name:'declined.bin',bytes:ab},{confirm:()=>true})).reason,'permission_denied')
  assert.equal(receivedB.length,previousFileCount)
  if(nativeHost){assert.equal(localChannels,2);assert.ok(digests>=6);console.log('原生宿主注册路径：无浏览器全局 crypto、两端均以本地可靠通道 id=0 配对，调用系统摘要 '+digests+' 次；并非真实手机。')}
  console.log('两个独立 werift 0.29.4 WebRTC 对端仅绑定 127.0.0.1，经过公开 nearby.chat：一致核对码、双向文字回执、131089 和 65553 字节双向完整比对、对端拒绝零文件。未使用 STUN/TURN，不是两台设备。')
}finally{for(const peer of active)peer.close();await Promise.allSettled(connections.map(pc=>pc.close()));if(nativeHost&&previousCrypto)Object.defineProperty(globalThis,'crypto',previousCrypto)}
