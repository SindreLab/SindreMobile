import test from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { openDeviceFileVault } from 'sindremobile/security/device'

// Synthetic bridge using actual Web Crypto operations. Does not attest Android hardware or Secure Enclave.
function fixture() {
  const keys = new Map()
  const snapshots = []
  const key = (scope,id) => keys.get(scope + ':' + id)
  const bridge = {
    async keyStore() { return 'android-keystore' },
    async hasKey(scope,id) { return !!key(scope,id) },
    async provision(scope,id) {
      if (key(scope,id)) return 'exists'
      const owned = await webcrypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
      keys.set(scope + ':' + id, owned)
      return 'created'
    },
    async remove(scope,id) { return keys.delete(scope + ':' + id) },
    async seal(scope,id,bytes) {
      snapshots.push(bytes.slice())
      const iv=webcrypto.getRandomValues(new Uint8Array(12))
      const body=await webcrypto.subtle.encrypt({name:'AES-GCM',iv},key(scope,id),bytes)
      return new Uint8Array([...iv,...new Uint8Array(body)])
    },
    async open(scope,id,bytes) {
      return webcrypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},key(scope,id),bytes.slice(12))
    },
  }
  return {bridge,snapshots}
}
test('device vault: unsupported means no fallback, no key creation on read or open',async()=>{
  assert.equal((await openDeviceFileVault('one')).reason,'unsupported')
  assert.equal((await openDeviceFileVault('bad:id')).reason,'execution_failed')
  const {bridge}=fixture()
  assert.equal((await openDeviceFileVault('one',{...bridge,keyStore:async()=>null})).reason,'unsupported')
  const a=(await openDeviceFileVault('one',bridge)).value
  assert.equal((await a.encryptFile(new Uint8Array(2),'v1')).ok,false)
  assert.equal(await bridge.hasKey('one','v1'),false)
})
test('application entry, session reopen, account/format/tamper rejection, no staged blank files',async()=>{
  const {bridge}=fixture()
  const a=(await openDeviceFileVault('one',bridge)).value
  assert.equal((await a.provision('v1')).value,'created')
  assert.equal((await a.provision('v1')).value,'exists')
  const file=new Uint8Array([0,1,2,255])
  const saved=(await a.encryptFile(file,'v1')).value
  const second=(await a.encryptFile(file,'v1')).value
  assert.notDeepEqual(saved.encrypted,second.encrypted)
  assert.deepEqual((await a.decryptFile(saved)).value,file)
  assert.equal((await a.decryptFile({...saved,store:'ios-secure-enclave'})).ok,false)
  const bad=saved.encrypted.slice(); bad[bad.length - 1]^=1
  assert.equal((await a.decryptFile({...saved,encrypted:bad})).ok,false)
  a.close()
  assert.equal((await a.decryptFile(saved)).ok,false)
  const b=(await openDeviceFileVault('one',bridge)).value
  const c=(await openDeviceFileVault('One',bridge)).value
  await c.provision('v1')
  assert.equal((await c.decryptFile(saved)).ok,false)
  assert.deepEqual((await b.decryptFile(saved)).value,file)
  assert.equal((await b.forget('v1',()=>false)).reason,'cancelled')
  assert.equal((await b.forget('v1',()=>true)).value,true)
  assert.equal((await b.decryptFile(saved)).ok,false)
  assert.equal((await b.forget('v1',()=>{throw Error('not called')})).value,false)
})
test('closed handles suppress pending decryption; oversized content never reaches native host',async()=>{
  const {bridge,snapshots}=fixture()
  const parent=(await openDeviceFileVault('one',bridge)).value
  await parent.provision('v')
  const blob=(await parent.encryptFile(new Uint8Array(0),'v')).value
  assert.equal((await parent.decryptFile(blob)).value.length,0)
  assert.equal((await parent.encryptFile(new Uint8Array(8*1024*1024+1),'v')).ok,false)
  assert.equal(snapshots.length,1)
  let go
  const later=new Promise(r=>{go=r})
  const delayed=(await openDeviceFileVault('one',{...bridge,open:async(...args)=>{await later;return bridge.open(...args)}})).value
  const result=delayed.decryptFile(blob)
  delayed.close();go()
  assert.equal((await result).ok,false)
})
