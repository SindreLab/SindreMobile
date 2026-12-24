import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { RTCPeerConnection as NodePeer } from 'werift'
const {nearby}=await import(createRequire(new URL('../../package.json',import.meta.url)).resolve('sindremobile/connect'))
const defer=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return{resolve,promise}}
const hosts=['A','B','C'],links=new Map(hosts.map(n=>[n,new Map()])),messages=new Map(hosts.map(n=>[n,[]]))
const sockets=[],live=[],rooms=[]
function connection(cfg){
 assert.deepEqual(cfg.iceServers,[])
 const p=new NodePeer({...cfg,iceAdditionalHostAddresses:['127.0.0.1'],iceInterfaceAddresses:{udp4:'127.0.0.1'},iceUseIpv4:true,iceUseIpv6:false})
 sockets.push(p);return p
}
async function link(one,two){
 const invite=defer(),reply=defer(),both=defer(),codes=[]
 const confirm=async({code})=>{codes.push(code);if(codes.length===2)both.resolve(codes[0]===codes[1]);return both.promise}
 const first=nearby.chat({createConnection:connection,timeoutMs:20000,exchange:v=>{invite.resolve(v);return reply.promise},confirm})
 const offered=await Promise.race([invite.promise,first.then(r=>{if(!r.ok)throw Error(r.reason)})])
 const second=nearby.chat({createConnection:connection,timeoutMs:20000,invite:offered,exchange:v=>{reply.resolve(v)},confirm})
 const [a,b]=await Promise.all([first,second]);assert.ok(a.ok);assert.ok(b.ok)
 links.get(one).set(two,a.value);links.get(two).set(one,b.value);live.push(a.value,b.value)
}
try{
 await Promise.all([link('A','B'),link('A','C'),link('B','C')])
 for(const self of hosts){
   const group=await nearby.createRoom({id:'local-only-qa',name:'三人协作',self,members:[...links.get(self)].map(([name,peer])=>({name,peer})),
     confirm:({members})=>members.join('')==='ABC',onText:msg=>messages.get(self).push(msg)})
   assert.ok(group.ok);rooms.push(group.value)
 }
 for(let i=0;i<3;i++){const sent=await rooms[i].sendText('from-'+hosts[i]);assert.ok(sent.ok);assert.equal(sent.value.state,'delivered')}
 for(const self of hosts)assert.deepEqual(messages.get(self),hosts.filter(n=>n!==self).map(from=>({from,text:'from-'+from})))
 rooms[2].close();const last=await rooms[0].sendText('no retries');assert.equal(last.value.state,'partial');assert.deepEqual(last.value.delivered,['B']);assert.deepEqual(last.value.failed,[{member:'C',reason:'permission_denied'}])
 console.log('3 个应用身份，3 对独立回环 WebRTC 会话；每人发言、合计 6 个接收回执；C 退出后 A 发送明确报告仅 B 送达。非三台设备。')
}finally{for(const room of rooms)room.close();for(const peer of live)peer.close();await Promise.allSettled(sockets.map(p=>p.close()))}
