import test from 'node:test'
import assert from 'node:assert/strict'
import {webcrypto} from 'node:crypto'
import {checkIntegrity,createDeviceCheck} from '../src/security/integrity.ts'
test('以正式 WebCrypto 对发布清单核对本应用资源，不改写输入，不把不匹配报为通过',async()=>{
  const data=new TextEncoder().encode('abc'),hex='ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  const digest=b=>webcrypto.subtle.digest('SHA-256',b)
  assert.deepEqual(await checkIntegrity(data,hex,{digest}),{ok:true,value:{matches:true,bytes:3}})
  assert.deepEqual(await checkIntegrity(new Uint8Array([97,98,100]),hex,{digest}),{ok:true,value:{matches:false,bytes:3}})
  assert.equal((await checkIntegrity(data,'wrong',{digest})).ok,false);assert.equal((await checkIntegrity(data,hex,{maxBytes:2,digest})).ok,false)
})
const stamp='2026-12-24T01:00:00Z'
test('Android 官方桥接：用户点按后才请求，服务端核对后只公开结论，取消/离线不冒充通过',async()=>{
  const calls=[]
  const native={async prepareIntegrityTokenProviderAsync(project){assert.equal(project,'123456');calls.push('prepare')},async requestIntegrityCheckAsync(hash){assert.equal(hash.length,43);calls.push('sdk');return 'synthetic-proof'}}
  const server={async challenge(purpose,kind){calls.push('challenge');assert.equal(purpose,'model.download');assert.equal(kind,'play-integrity');return {id:'unit.intent',challenge:'A'.repeat(43)}},async verify(e){assert.equal(e.proof,'synthetic-proof');calls.push('verify');return {id:e.id,policy:'unknown',checkedAt:stamp}}}
  const d=createDeviceCheck({platform:'android',cloudProjectNumber:'123456',native,server})
  assert.deepEqual(calls,[]);assert.equal((await d.checkDevice('model.download',()=>false)).reason,'cancelled');assert.deepEqual(calls,[])
  assert.deepEqual(await d.checkDevice('model.download',()=>true),{ok:true,value:{policy:'unknown',source:'play-integrity',checkedAt:stamp}})
  assert.deepEqual(calls,['challenge','prepare','sdk','verify']);await d.checkDevice('model.download',()=>true);assert.equal(calls.filter(v=>v==='prepare').length,1)
  server.verify=async()=>{throw Error('fixture private diagnostic')};const failed=await d.checkDevice('model.download',()=>true);assert.equal(failed.ok,false);assert.equal(JSON.stringify(failed).includes('fixture private'),false)
})
test('iOS 只用应用已注册 key 的官方断言；浏览器、不支持的设备和伪会话回执不会获得证明',async()=>{
  let calls=0
  const native={isSupported:true,generateAssertionAsync:async(key,challenge)=>{calls++;assert.equal(key,'previously-enrolled');assert.equal(challenge,'opaque-per-request');return 'sample-assertion'}}
  const server={challenge:async()=>({id:'own.request',challenge:'opaque-per-request'}),verify:async input=>{assert.equal(input.keyId,'previously-enrolled');return {id:'own.request',policy:'accepted',checkedAt:stamp}}}
  const check=(platform,key)=>createDeviceCheck({platform,native,server,registeredKeyId:async()=>key}).checkDevice('profile.change',()=>true)
  assert.equal((await check('web')).reason,'unsupported');assert.equal((await check('ios')).reason,'unavailable');assert.equal(calls,0)
  assert.deepEqual((await check('ios','previously-enrolled')).value,{source:'app-attest',policy:'accepted',checkedAt:stamp})
  server.verify=async()=>({id:'other',policy:'accepted',checkedAt:stamp});assert.equal((await check('ios','previously-enrolled')).ok,false)
})
