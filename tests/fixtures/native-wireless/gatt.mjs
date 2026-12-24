import assert from 'node:assert/strict'
import {bluetooth} from 'sindremobile/hardware/bluetooth'
/** 跑真实对外 API，原生设备、字节及平台回调均为合成夹具。 */
export async function checkGatt(driver,id) {
  const s='0000180f-0000-1000-8000-00805f9b34fb'
  const c='00002a19-0000-1000-8000-00805f9b34fb'
  const opts={deviceId:id,serviceId:'180f',characteristicId:'2a19'}
  let discovered=0, writes=[],removed=0,monitor,readValue,late
  const reply={deviceID:id,serviceUUID:s,uuid:c,value:'AP+A',isReadable:true,isWritableWithResponse:true,isWritableWithoutResponse:false,isNotifiable:true,isIndicatable:false}
  const methods={
    async discoverAllServicesAndCharacteristicsForDevice(peer){assert.equal(peer,id);discovered++;return {id}},
    async servicesForDevice(peer){return [{deviceID:peer,uuid:s,isPrimary:true}]},
    async characteristicsForDevice(peer,service){assert.equal(peer,id);assert.equal(s,service);return [reply]},
    async readCharacteristicForDevice(peer,service,characteristic){assert.equal(peer,id);assert.equal(service,s);assert.equal(characteristic,c);return readValue??reply},
    async writeCharacteristicWithResponseForDevice(peer,service,characteristic,value){writes.push(value);return reply},
    monitorCharacteristicForDevice(peer,service,characteristic,cb){monitor=cb;return {remove(){removed++}}},
    async cancelTransaction(){},
  }
  Object.assign(driver,methods)
  assert.equal((await bluetooth.read({...opts,deviceId:'not-owned'})).reason,'unavailable')
  assert.deepEqual((await bluetooth.getServices(id)).value,[{id:s,primary:true}])
  assert.deepEqual((await bluetooth.getCharacteristics({deviceId:id,serviceId:s})).value,[{
    id:c,read:true,write:true,writeDefault:true,writeNoResponse:false,notify:true,indicate:false,
  }])
  assert.deepEqual([...new Uint8Array((await bluetooth.read(opts)).value)],[0,255,128])
  readValue={...reply,deviceID:'unselected'};assert.equal((await bluetooth.read(opts)).reason,'execution_failed')
  readValue={...reply,value:'@@@'};assert.equal((await bluetooth.read(opts)).reason,'execution_failed')
  readValue=new Promise(r=>late=r)
  const stop=new AbortController(),inflight=bluetooth.read({...opts,signal:stop.signal})
  await new Promise(yes=>setImmediate(yes))
  stop.abort();assert.equal((await inflight).reason,'cancelled')
  assert.equal((await bluetooth.read(opts)).reason,'unavailable')
  late(reply);readValue=undefined;await new Promise(yes=>setImmediate(yes))
  const bytes=Uint8Array.of(1,0,255,128,2).subarray(1,4)
  assert.deepEqual((await bluetooth.write({...opts,value:bytes})).value,{acceptedBytes:3});assert.deepEqual(writes,['AP+A'])
  assert.equal((await bluetooth.write({...opts,value:new Uint8Array(513)})).reason,'execution_failed')
  assert.equal((await bluetooth.write({...opts,value:bytes,writeType:'writeNoResponse'})).reason,'unsupported')
  assert.deepEqual(writes,['AP+A']);assert.equal(discovered,1)
  const received=[], sub=await bluetooth.subscribe(opts,data=>received.push([...new Uint8Array(data)]))
  assert.equal(sub.ok,true);monitor(null,reply);assert.deepEqual(received,[[0,255,128]])
  assert.equal((await bluetooth.subscribe(opts,()=>{})).reason,'unavailable')
  await sub.value.unsubscribe();await sub.value.unsubscribe();monitor(null,reply);assert.equal(removed,1);assert.equal(received.length,1)
  const active=await bluetooth.subscribe(opts,data=>received.push(data));assert.equal(active.ok,true)
  return ()=>{
    assert.equal(removed,2);monitor(null,reply);assert.equal(received.length,1)
    for(const method of Object.keys(methods))delete driver[method]
  }
}
