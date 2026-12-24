import test from 'node:test'
import assert from 'node:assert/strict'
import {sensor,setExpoSensorHost} from 'sindremobile/hardware/sensor'
const tick=()=>new Promise(yes=>setImmediate(yes))
function replace(key,value){
  const previous=Object.getOwnPropertyDescriptor(globalThis,key)
  Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  return ()=>{if(previous)Object.defineProperty(globalThis,key,previous);else delete globalThis[key]}
}
async function env(name,bindings,run){
  const previous=process.env.TARO_ENV,undo=[]
  try{
    process.env.TARO_ENV=name
    for(const [key,value] of Object.entries(bindings))undo.push(replace(key,value))
    await run()
  }finally{if(previous===undefined)delete process.env.TARO_ENV;else process.env.TARO_ENV=previous;for(const fn of undo.reverse())fn()}
}
function wxDriver(){
  const state={starts:0,stops:0,hides:0,samples:0,hold:false,refuse:false}
  const driver={
    onAppHide:fn=>{state.hide=fn;state.hides++},offAppHide:fn=>{assert.equal(fn,state.hide);delete state.hide;state.hides--},
    onCompassChange:fn=>{state.f=fn;state.samples++},offCompassChange:fn=>{assert.equal(state.f,fn);delete state.f;state.samples--},
    startCompass:opt=>{state.starts++;state.pending=opt;if(state.refuse)opt.fail({errMsg:'startCompass:fail auth deny'});else if(!state.hold)opt.success({})},
    stopCompass:opt=>{state.stops++;opt.success({})},
  }
  return {state,driver}
}
test('微信前台两个读取共享首个罗盘源并分别交付，拒绝启动不停止其他消费者',async()=>{
  const {state:s,driver}=wxDriver()
  await env('weapp',{wx:driver},async()=>{
    const a=sensor.getCompass(),b=sensor.getCompass();await tick();assert.equal(s.starts,1);s.f({direction:360})
    const [x,y]=await Promise.all([a,b]);assert.deepEqual(x.value,{degrees:0,reference:'platform'});assert.notEqual(x.value,y.value)
    assert.equal(s.stops,1);assert.equal(s.hides,0);assert.equal(s.samples,0)
    s.refuse=true;assert.equal((await sensor.getCompass()).reason,'permission_denied')
    assert.equal(s.stops,1);assert.equal(s.samples,0)
    assert.equal((await sensor.getLight()).reason,'unsupported')
  })
})
test('微信 start 延迟：取消即撤自身监听，迟到成功只停止旧源，后续订阅可用',async()=>{
  const {state:s,driver}=wxDriver()
  await env('weapp',{wx:driver},async()=>{
    s.hold=true;const controller=new AbortController(),a=sensor.getCompass({signal:controller.signal})
    await tick();const old=s.pending;controller.abort();assert.equal((await a).reason,'cancelled')
    assert.equal(s.samples,0);assert.equal(s.hides,0);assert.equal(s.stops,0)
    const b=sensor.getCompass({timeoutMs:500});await tick();assert.equal(s.starts,1)
    old.success({});await tick();assert.equal(s.starts,2);assert.equal(s.stops,1)
    s.pending.success({});s.f({direction:12});assert.equal((await b).value.degrees,12);assert.equal(s.stops,2)
  })
})
test('微信后台失效后清理；H5 未开放的宿主不造数',async()=>{
  const {state:s,driver}=wxDriver()
  await env('weapp',{wx:driver},async()=>{
    const p=sensor.getCompass();await tick();s.hide();assert.equal((await p).reason,'cancelled');await tick();assert.equal(s.stops,1)
  })
  await env('h5',{isSecureContext:false},async()=>{
    for(const r of [await sensor.getAcceleration(),await sensor.getLight(),setExpoSensorHost({})])assert.equal(r.reason,'unsupported')
  })
})
test('H5 经真实 EventTarget 调用形状：单位、拒绝、错误读数和前后台清理；无物理测量',async()=>{
  const doc=new EventTarget();doc.visibilityState='visible';let source,starts=0,stops=0,blocked=false
  class Accelerometer extends EventTarget{
    constructor(options){super();assert.equal(options.frequency,10);if(blocked)throw new DOMException('blocked','SecurityError');source=this}
    start(){starts++}stop(){stops++}
  }
  await env('h5',{document:doc,isSecureContext:true,Accelerometer},async()=>{
    const p=sensor.getAcceleration();await tick();Object.assign(source,{x:0,y:1,z:-9.81});source.dispatchEvent(new Event('reading'))
    assert.deepEqual((await p).value,{x:0,y:1,z:-9.81,unit:'m/s²'});assert.equal(starts,1);assert.equal(stops,1)
    const b=sensor.getAcceleration();await tick();Object.assign(source,{x:NaN,y:1,z:2});source.dispatchEvent(new Event('reading'))
    assert.equal((await b).reason,'execution_failed');await tick();assert.equal(stops,2)
    const c=sensor.getAcceleration();await tick();doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'))
    assert.equal((await c).reason,'cancelled');await tick();assert.equal(stops,3)
    doc.visibilityState='visible';blocked=true;assert.equal((await sensor.getAcceleration()).reason,'permission_denied')
  })
})
