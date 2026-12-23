import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { taroCamera } from '../src/hardware/camera/taro.ts'
import { createCameraMedia, bindNativeCamera, currentNativeCamera } from '../src/hardware/camera/access.ts'
import { createExpoCameraDriver } from '../src/hardware/camera/expo-driver.ts'

const granted={granted:true,canAskAgain:true}, denied={granted:false,canAskAgain:false}
const media=(type='image')=>({canceled:false,assets:[{uri:'file:///tmp/synthetic',type,fileName:'demo',fileSize:5,exif:{synthetic:true}}]})
const basic=()=>({getCameraPermissionsAsync:async()=>granted,requestCameraPermissionsAsync:async()=>assert.fail(),
  launchImageLibraryAsync:async()=>media(),launchCameraAsync:async()=>media()})
const native=(picker=basic(),show=()=>{},visible=()=>true)=>{const host=createExpoCameraDriver(picker,show,visible)
  return {...host,...createCameraMedia('TEST',()=>host.driver)}}
const reason=async(p,value)=>assert.equal((await p).reason,value)
const wx=(api={})=>taroCamera('weapp',{canIUse:()=>true,...api})

test('WeChat chooses the requested code family; no eager operations',async()=>{
  const calls=[]; const {camera}=wx({scanCode:async opt=>{calls.push(opt);return {result:'demo',path:'not returned'}}})
  assert.deepEqual(calls,[])
  assert.deepEqual(await camera.scanQRCode(),{ok:true,value:'demo'})
  assert.deepEqual(await camera.scanBarcode(),{ok:true,value:'demo'})
  assert.deepEqual(calls,[{scanType:['qrCode']},{scanType:['barCode']}])
})
test('WeChat captures/photo/video/album once with correct source, no EXIF or other assets',async()=>{
  const calls=[]; const {camera,image}=wx({chooseMedia:async v=>{calls.push(v);return {tempFiles:[{tempFilePath:'wxfile://tmp/demo.jpg',fileType:v.mediaType[0],size:8}]}}})
  for(const r of [await camera.takePhoto(),await camera.recordVideo({maxSeconds:15}),await image.pick()])
    assert.deepEqual(r,{ok:true,value:{path:'wxfile://tmp/demo.jpg',name:'demo.jpg',size:8}})
  assert.deepEqual(calls.map(x=>[x.count,x.sourceType[0],x.mediaType[0],x.maxDuration]),[[1,'camera','image',undefined],[1,'camera','video',15],[1,'album','image',undefined]])
})
test('unsupported states never open hardware; invalid capture input is rejected',async()=>{
  const {camera,image}=wx({canIUse:()=>false,scanCode:()=>assert.fail(),chooseMedia:()=>assert.fail()})
  for(const r of [camera.scanQRCode,camera.scanBarcode,camera.takePhoto,camera.recordVideo,image.pick])await reason(r(),'unsupported')
  const a=native()
  for(const n of [0,2,61,3.5,NaN]) await reason(a.camera.recordVideo({maxSeconds:n}),'execution_failed')
  const b=wx({chooseMedia:async()=>({type:'video',tempFiles:[{tempFilePath:'foo',size:12}]})})
  await reason(b.camera.takePhoto(),'execution_failed')
})
test('camera failure distinction stays safe for surfaced messages',async()=>{
  for(const [s,r] of [['cancel','cancelled'],['auth deny','permission_denied'],['camera busy','unavailable'],['unknown','execution_failed']]){
    const {camera}=wx({scanCode:async()=>{throw {errMsg:s+' private-sample'}}})
    const result=await camera.scanBarcode(); assert.equal(result.reason,r);assert.ok(!result.message.includes('private-sample'))
  }
})
test('native gallery only opens narrow picker, capture checks permission, no implicit storage permission',async()=>{
  const calls=[]; const p=basic()
  p.launchImageLibraryAsync=async o=>{calls.push(['album',o]);return media()}
  p.getCameraPermissionsAsync=async()=>{calls.push('check');return {...granted,granted:false}}
  p.requestCameraPermissionsAsync=async()=>{calls.push('request');return granted}
  p.launchCameraAsync=async o=>{calls.push(['camera',o]);return media('video')}
  const a=native(p);assert.deepEqual(calls,[]);assert.deepEqual(await a.image.pick(),{ok:true,value:{name:'demo',path:'file:///tmp/synthetic',size:5}})
  assert.deepEqual(await a.camera.recordVideo(),{ok:true,value:{name:'demo',path:'file:///tmp/synthetic',size:5}})
  assert.deepEqual(calls,[['album',{mediaTypes:['images'],allowsEditing:false,base64:false,exif:false}],'check','request',
    ['camera',{mediaTypes:['videos'],allowsEditing:false,base64:false,exif:false,videoMaxDuration:10}]])
})
test('locked permission, no active app, missing adapter, cancel, wrong kind, nonlocal path, disposed before prompt',async()=>{
  const p=basic();p.getCameraPermissionsAsync=async()=>denied; p.launchCameraAsync=()=>assert.fail();const a=native(p)
  await reason(a.camera.takePhoto(),'permission_denied');await reason(a.camera.scanBarcode(),'permission_denied')
  await reason(native(basic(),()=>{},()=>false).camera.scanQRCode(),'unavailable')
  await reason(createCameraMedia('TEST',()=>undefined).camera.takePhoto(),'unsupported')
  for(const r of [{canceled:true,assets:null},media('video'),{canceled:false,assets:[{uri:'https://example.invalid/demo',type:'image'}]}]){
    const b=native({...basic(),launchImageLibraryAsync:async()=>r});await reason(b.image.pick(),r.canceled?'cancelled':'execution_failed')
  }
  let done; const q=native({...basic(),getCameraPermissionsAsync:()=>new Promise(r=>done=r)})
  const pending=q.camera.scanQRCode();q.dispose();done({...denied,canAskAgain:true});await reason(pending,'cancelled')
})
test('native scan filters formats, completes exactly once, cancels stale request and gates simultaneous actions',async()=>{
  const frames=[]; const a=native(basic(),f=>frames.push(f))
  const first=a.camera.scanQRCode();await tick();const f=frames.at(-1);assert.equal(f.kind,'qr')
  await reason(a.image.pick(),'unavailable');a.decode(f,'code128','wrong');assert.equal(frames.at(-1),f)
  a.decode(f,'qr','first');a.decode(f,'qr','old');assert.deepEqual(await first,{ok:true,value:'first'});assert.equal(frames.at(-1),null)
  const second=a.camera.scanBarcode();await tick();const g=frames.at(-1);a.cancel(f);a.decode(f,'qr','stale')
  a.decode(g,'qr','wrong');assert.equal(frames.at(-1),g);a.decode(g,'ean13','12345')
  assert.deepEqual(await second,{ok:true,value:'12345'})
  for(const action of [(h,f)=>h.cancel(f),(h)=>h.visibility('background'),(h,f)=>h.failed(f)]){
    const s=a.camera.scanQRCode();await tick();const f=frames.at(-1);action(a,f);assert.ok(['cancelled','unavailable'].includes((await s).reason));assert.equal(frames.at(-1),null)
  }
})
test('background cancellation does not request permission after reactivation; old owner cannot unregister a newer host',async()=>{
  let complete,requests=0; const a=native({...basic(),getCameraPermissionsAsync:()=>new Promise(r=>complete=r),
    requestCameraPermissionsAsync:async()=>{requests++;return granted}})
  const p=a.camera.scanBarcode();a.visibility('background');complete({granted:false,canAskAgain:true});await reason(p,'cancelled');await tick();assert.equal(requests,0)
  const x={},y={};const rx=bindNativeCamera(x), ry=bindNativeCamera(y);assert.equal(currentNativeCamera(),y);rx();assert.equal(currentNativeCamera(),y);ry()
})

