import assert from 'node:assert/strict'
import {test} from 'node:test'
import {configureNativeHttps,nearby} from 'sindremobile/connect'
const peer={label:'known',certificate:'-----BEGIN CERTIFICATE-----\naA==\n-----END CERTIFICATE-----',fingerprint:'AB'.repeat(32)}
const config=signal=>({label:'端',peer,signal,confirmListen:()=>true,confirm:()=>true,onStored:()=>{}})
function bridge(overrides={}){
 let opens=0,prompts=0
 const h={available:()=>true,foreground:()=>true,permission:async()=>{prompts++;return true},onBackground:()=>()=>{},
  getIdentity:async()=>peer,getLocalAddress:async()=>null,events:()=>()=>{},randomBytes:n=>new Uint8Array(n),async start(){opens++;throw Error('should not open')},
  allowBody(){},reply(){},stop:async()=>{},...overrides}
 configureNativeHttps(h);return {opens:()=>opens,prompts:()=>prompts}
}
test('没有端侧 HTTPS 模块不走云代理；用户未同意、接口不明确、系统拒绝或迟来同意均不开服务', async()=>{
 bridge({available:()=>false});const ctl=new AbortController(),opts=config(ctl.signal)
 assert.equal((await nearby.receive(opts)).reason,'unsupported')
 let b=bridge();assert.equal((await nearby.receive(opts)).reason,'unavailable');assert.equal(b.opens(),0);assert.equal(b.prompts(),0)
 b=bridge({getLocalAddress:async()=>'192.168.1.10'})
 assert.equal((await nearby.receive({...opts,confirmListen:()=>false})).reason,'cancelled');assert.equal(b.opens(),0);assert.equal(b.prompts(),0)
 b=bridge({getLocalAddress:async()=>'192.168.1.10',permission:async()=>false})
 assert.equal((await nearby.receive(opts)).reason,'permission_denied');assert.equal(b.opens(),0)
 const c=new AbortController();let accept,started;const entered=new Promise(r=>{started=r})
 b=bridge({getLocalAddress:async()=>'192.168.1.10'})
 const pending=nearby.receive({...config(c.signal),confirmListen:()=>new Promise(r=>{accept=r;started()})})
 await entered;c.abort();assert.equal((await pending).reason,'cancelled');accept(true);await new Promise(r=>setTimeout(r,1))
 assert.equal(b.opens(),0);assert.equal(b.prompts(),0)
})
