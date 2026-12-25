import assert from 'node:assert/strict'

let attemptedLoads=0
globalThis.require=name=>{
  assert.equal(name,'react-native')
  attemptedLoads++
  throw Object.assign(new Error('missing fixture host'),{code:'MODULE_NOT_FOUND'})
}
const {accessibility,clipboard,share,setNativeActionHosts}=await import('sindremobile/system/actions')
// 仅导入旧/新公开动作，不加载或要求安装原生宿主。
assert.equal(attemptedLoads,0)
assert.equal((await clipboard.copy('sample')).reason,'unsupported')
assert.equal((await share.file('file:///synthetic.txt')).reason,'unsupported')
setNativeActionHosts({clipboard:{setStringAsync:async()=>true}})
assert.deepEqual(await clipboard.copy('sample'),{ok:true,value:undefined})
assert.equal(attemptedLoads,0)
assert.equal((await accessibility.getStatus()).reason,'unsupported')
assert.equal((await accessibility.openSettings()).reason,'unsupported')
assert.equal(attemptedLoads,2)
