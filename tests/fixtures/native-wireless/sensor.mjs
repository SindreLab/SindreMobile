import assert from 'node:assert/strict'
import {sensor,setExpoSensorHost} from 'sindremobile/hardware/sensor'
import {listeners,AppState,Platform} from './rn.mjs'
const tick=()=>new Promise(yes=>setImmediate(yes))
assert.equal((await sensor.getAcceleration()).reason,'unsupported')
const data=new Map(),counts=new Map()
let gate='granted',requests=0
function device(name) {
  const stat={start:0,stop:0};counts.set(name,stat)
  const subscribe=fn=>{stat.start++;data.set(name,fn);return {remove(){stat.stop++;data.delete(name)}}}
  return {
    isAvailableAsync:async()=>true,getPermissionsAsync:async()=>({status:gate}),
    requestPermissionsAsync:async()=>{requests++;return {status:'granted'}},addListener:subscribe,watchStepCount:subscribe,
  }
}
const accelerometer=device('acceleration'), light=device('light'), pedometer=device('steps'),pressure=device('pressure')
setExpoSensorHost({Accelerometer:accelerometer,Barometer:pressure,LightSensor:light,Pedometer:pedometer})
const values=[], a=sensor.subscribe('acceleration',v=>values.push(v)), b=sensor.getAcceleration()
await tick();assert.equal(counts.get('acceleration').start,1);assert.equal(setExpoSensorHost({}).reason,'unavailable')
data.get('acceleration')({x:-1,y:0,z:1})
const session=await a
assert.deepEqual((await b).value,{x:-1,y:0,z:1,unit:'g'});assert.equal(counts.get('acceleration').stop,0)
assert.equal(values.length,1);assert.equal((await session.value.unsubscribe()).ok,true)
assert.equal((await session.value.unsubscribe()).ok,true);assert.equal(counts.get('acceleration').stop,1);assert.equal(listeners.size,0)
gate='denied';assert.equal((await sensor.getSteps()).reason,'permission_denied');assert.equal(requests,0)
gate='undetermined';const p=sensor.getSteps();await tick();assert.equal(requests,1);data.get('steps')({steps:12})
assert.deepEqual((await p).value,{steps:12,period:'session'});assert.equal(counts.get('steps').stop,1)
gate='granted'
if(Platform.OS==='android'){
 const l=sensor.getLight();await tick();data.get('light')({illuminance:0});assert.deepEqual((await l).value,{lux:0})
}else assert.equal((await sensor.getLight()).reason,'unsupported')
const bad=sensor.getPressure();await tick();data.get('pressure')({pressure:-42});assert.equal((await bad).reason,'execution_failed')
const controller=new AbortController(),cancel=sensor.getAcceleration({signal:controller.signal});await tick();controller.abort()
assert.equal((await cancel).reason,'cancelled');await tick();assert.equal(data.has('acceleration'),false)
const background=sensor.getAcceleration();await tick()
AppState.currentState='background';for(const f of [...listeners])f('background')
assert.equal((await background).reason,'cancelled');await tick();assert.equal(data.has('acceleration'),false);assert.equal(listeners.size,0)
AppState.currentState='active'
assert.equal((await sensor.getGyroscope()).reason,'unsupported')
assert.equal((await sensor.getProximity()).reason,'unsupported')
let near,started=0,stopped=0,removed=0
const proximity={addListener(name,cb){assert.equal(name,'onSindreProximity');near=cb;return {remove(){near=undefined;removed++}}},
  async startProximity(){started++;return true},async stopProximity(){stopped++}}
setExpoSensorHost({Accelerometer:accelerometer,Proximity:proximity})
const p1=sensor.getProximity(),p2=sensor.subscribe('proximity',()=>{})
await tick();assert.equal(started,1);near({near:false});assert.deepEqual((await p1).value,{near:false})
const hold=await p2;assert.equal(stopped,0);await hold.value.unsubscribe();assert.equal(stopped,1);assert.equal(removed,1)
proximity.startProximity=async()=>false
assert.equal((await sensor.getProximity()).reason,'unsupported');assert.equal(removed,2);assert.equal(stopped,1)
assert.equal((await sensor.getAcceleration({timeoutMs:10})).reason,'unavailable')
await tick();assert.equal(data.size,0);assert.equal(listeners.size,0)
