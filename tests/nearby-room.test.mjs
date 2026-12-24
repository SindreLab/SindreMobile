import test from 'node:test'
import assert from 'node:assert/strict'
import { nearby } from 'sindremobile/connect'
import { messageSession } from '../src/connect/messaging.ts'

const labels=['甲','乙','丙']
function peers(names=labels){
 const byName=new Map(names.map(n=>[n,new Map()])),plain=[],live=[]
 function endpoint(port){
   const ch=new EventTarget()
   Object.assign(ch,{readyState:'open',send:v=>port.postMessage(v)})
   port.addEventListener('message',e=>ch.dispatchEvent(new MessageEvent('message',{data:e.data})));port.start();return ch
 }
 for(let i=0;i<names.length;i++)for(let j=i+1;j<names.length;j++){
   const {port1,port2}=new MessageChannel(),a=endpoint(port1),b=endpoint(port2)
   const close=()=>{a.readyState='closed';b.readyState='closed';port1.close();port2.close();a.dispatchEvent(new Event('close'));b.dispatchEvent(new Event('close'))}
   const one=messageSession(a,'a',{onText:v=>plain.push(v)},close),two=messageSession(b,'b',{onText:v=>plain.push(v)},close)
   byName.get(names[i]).set(names[j],one);byName.get(names[j]).set(names[i],two);live.push(one,two)
 }
 const config=(self,extras={})=>({id:'workshop-3',name:'同局域网',self,members:[...byName.get(self)].map(([name,peer])=>({name,peer})),confirm:()=>true,onText:()=>{},...extras})
 return {config,plain,byName,close:()=>live.forEach(x=>x.close())}
}
test('三方均同意同一名单后，每一方可发言；退出只解除群聊，单聊仍正常',async()=>{
 const net=peers(),events=Object.fromEntries(labels.map(n=>[n,[]])),rooms=[]
 try{
 for(const self of labels){const joined=await nearby.createRoom(net.config(self,{confirm:r=>{assert.deepEqual(new Set(r.members),new Set(labels));return true},onText:item=>events[self].push(item)}));assert.ok(joined.ok);rooms.push(joined.value)}
 for(let i=0;i<3;i++){const data=await rooms[i].sendText('消息 '+i);assert.ok(data.ok);assert.equal(data.value.state,'delivered');assert.deepEqual(new Set(data.value.delivered),new Set(labels.filter(x=>x!==labels[i])))}
 assert.deepEqual(events['丙'],[{from:'甲',text:'消息 0'},{from:'乙',text:'消息 1'}]);assert.deepEqual(net.plain,[])
 rooms[2].close();const after=await rooms[0].sendText('仅已加入者收到');assert.equal(after.value.state,'partial')
 assert.deepEqual(after.value.delivered,['乙']);assert.deepEqual(after.value.failed,[{member:'丙',reason:'permission_denied'}])
 assert.equal(net.plain.length,0);assert.equal((await net.byName.get('甲').get('丙').sendText('仍可单聊')).ok,true)
 assert.deepEqual(net.plain,['仍可单聊']);assert.equal((await rooms[2].sendText('已退出')).reason,'cancelled')
 }finally{rooms.forEach(x=>x.close());net.close()}
})
test('拒绝仿冒会话、重复成员、重复会话、不同名单；不向未确认的普通聊天框投递',async()=>{
 const net=peers(),opened=[]
 try{
 let calls=0;const cfg=net.config('甲',{confirm:()=>{calls++;return true}})
 assert.equal((await nearby.createRoom({...cfg,members:[cfg.members[0],cfg.members[0]]})).reason,'execution_failed')
 assert.equal((await nearby.createRoom({...cfg,members:[cfg.members[0],{name:'丁',peer:cfg.members[0].peer}]})).reason,'execution_failed')
 assert.equal((await nearby.createRoom({...cfg,members:[cfg.members[0],{name:'丁',peer:{sendText:()=>{}}}]})).reason,'unsupported')
 assert.equal(calls,0)
 const allowed=await nearby.createRoom(cfg);opened.push(allowed.value)
 assert.equal((await nearby.createRoom(cfg)).reason,'unavailable')
 assert.equal((await nearby.createRoom(net.config('乙',{confirm:()=>false}))).reason,'permission_denied')
 const wrong=await nearby.createRoom(net.config('丙',{name:'不同名单的另一个群'}));opened.push(wrong.value)
 const r=await allowed.value.sendText('不可误送');assert.equal(r.value.state,'undelivered');assert.equal(r.value.failed.length,2)
 assert.deepEqual(net.plain,[])
 }finally{opened.forEach(x=>x.close());net.close()}
})
test('审批取消或超时不留下群绑定；成员拒收明确返回，稍后由用户手动重试',async()=>{
 const net=peers(),ctl=new AbortController();let finish
 try{
 const waiting=nearby.createRoom(net.config('甲',{signal:ctl.signal,confirm:()=>new Promise(r=>{finish=r})}))
 await new Promise(r=>setImmediate(r));ctl.abort();assert.equal((await waiting).reason,'cancelled');finish(true)
 const expired=await nearby.createRoom(net.config('甲',{timeoutMs:5,confirm:()=>new Promise(()=>{})}));assert.equal(expired.reason,'unavailable')
 const a=(await nearby.createRoom(net.config('甲'))).value,b=(await nearby.createRoom(net.config('乙',{onText:()=>{throw Error('not accepting')}}))).value
 const c=(await nearby.createRoom(net.config('丙'))).value
 const r=await a.sendText('需要回执');assert.equal(r.value.state,'partial');assert.deepEqual(r.value.failed,[{member:'乙',reason:'permission_denied'}])
 a.close();b.close();c.close()
 }finally{net.close()}
})
