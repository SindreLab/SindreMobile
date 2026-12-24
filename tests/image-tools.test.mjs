import test from 'node:test'
import assert from 'node:assert/strict'
import qr from 'qrcode-generator'
import {qrcode,renderQRCode,renderQrImage} from '../src/graphics/qrcode.ts'
import {imageTools,setImageEditor} from '../src/graphics/image-tools.ts'
import {createNativeImageEditor} from '../src/graphics/image-editor-native.ts'
test('普通二维码复用实际国际标准编码器，ASCII 与已有配对码图完全相同，中文按 UTF-8 字节',async()=>{
 const factory=qr;const code=factory(0,'M');code.addData('SM-123','Byte');code.make()
 const a=await qrcode.generate('SM-123')
 assert.equal(a.ok,true);assert.equal(a.value.imageUri,code.createDataURL(4,16))
 assert.deepEqual(renderQrImage(factory,'SM-123'),{width:a.value.width,imageUri:a.value.imageUri})
 const t='口腔 QA 😀',expected=factory(0,'M');expected.addData(String.fromCharCode(...new TextEncoder().encode(t)));expected.make()
 const unicode=renderQRCode(factory,t);assert.equal(unicode.imageUri,expected.createDataURL(4,16));assert.equal(unicode.width,(unicode.moduleCount+8)*4)
 assert.ok(unicode.svg.includes('<svg'));assert.equal((await qrcode.generate('')).ok,false);assert.equal((await qrcode.generate('x',{quietZone:1})).ok,false)
})
test('像素裁剪与标注不改原图，输入边界准确，输出保留原始坐标语义',async()=>{
 const input={width:20,height:20,data:new Uint8Array(1600).fill(80)},crop=await imageTools.crop(input,[4,3,6,5])
 assert.equal(crop.ok,true);assert.equal(crop.value.width,6);assert.equal(crop.value.height,5)
 assert.equal((await imageTools.crop(input,[18,0,5,4])).ok,false)
 const annotated=await imageTools.annotate(input,[{kind:'distance',from:[2,4],to:[16,4]}],{radius:2,color:[0,255,0]})
 assert.ok(annotated.ok);assert.deepEqual([...annotated.value.data.slice((4*20+9)*4,(4*20+9)*4+4)],[0,255,0,255])
 assert.ok(input.data.every(x=>x===80));assert.equal((await imageTools.annotate(input,[{kind:'point',at:[21,0]}])).ok,false)
})
test('可选原生图片宿主调用官方裁剪和尺寸保留接口、临时文件释放，未绑定明确降级',async()=>{
 let w=400,h=200,contexts=0,released=0,deleted=[]
 const sdk={SaveFormat:{JPEG:'jpeg',PNG:'png'},ImageManipulator:{manipulate(src){contexts++;return{
  crop(r){w=r.width;h=r.height;return this},resize(r){if(r.width){h=Math.round(h*r.width/w);w=r.width}else{w=Math.round(w*r.height/h);h=r.height}return this},
  async renderAsync(){return{width:w,height:h,release(){released++},async saveAsync(opts){return {uri:'file:///output.'+opts.format,width:w,height:h}}}},release(){released++}}}}}
 const off=setImageEditor(createNativeImageEditor(sdk,{async info(){w=400;h=200;return{width:w,height:h}},releaseOwned(uri){deleted.push(uri)}}))
 let r=await imageTools.crop('file:///input.png',[12,8,60,30]);assert.ok(r.ok);assert.equal(r.value.width,60);await r.value.release();await r.value.release()
 r=await imageTools.compress('file:///input.png',{maxSide:100,quality:.6});assert.ok(r.ok);assert.equal(r.value.height,50);await r.value.release()
 assert.equal(contexts,2);assert.equal(released,4);assert.equal(deleted.length,2);off()
 assert.equal((await imageTools.crop('file:///input.png',[0,0,10,10])).reason,'unsupported')
 assert.equal((await imageTools.compress('https://external.example/a.png')).ok,false)
})
test('压缩取消及错误格式不把原始输入当输出，释放迟到结果',async()=>{
 let release=0
 const off=setImageEditor({platform:'TEST',async compress(path){return{uri:path,width:100,height:100,release(){release++}}}})
 assert.equal((await imageTools.compress('/input.png')).ok,false);assert.equal(release,0);off()
 const abort=new AbortController(),off2=setImageEditor({platform:'TEST',async compress(){abort.abort();return{uri:'/generated.png',width:100,height:100,type:'png',release(){release++}}}})
 assert.equal((await imageTools.compress('/input.png',{signal:abort.signal})).reason,'cancelled');assert.equal(release,1);off2()
})
test('微信官方图片压缩仅将已选择路径交给宿主，验证实际输出尺寸和格式',async()=>{
 const calls=[]
 globalThis.wx={getImageInfo({src,success}){success(src==='/source.jpg'?{width:400,height:200,type:'jpg'}:{width:100,height:50,type:'jpg'})},
 compressImage(o){calls.push([o.src,o.quality,o.compressedWidth,o.compressedHeight]);o.success({tempFilePath:'/new.jpg'})}}
 try{const r=await imageTools.compress('/source.jpg',{quality:.7,maxSide:100});assert.ok(r.ok);assert.equal(r.value.type,'jpeg');assert.deepEqual(calls,[['/source.jpg',70,100,undefined]])
  assert.equal((await imageTools.compress('/source.jpg',{format:'png',maxSide:100})).ok,false)
  assert.equal((await imageTools.crop('/source.jpg',[0,0,10,10])).reason,'unsupported')
 }finally{delete globalThis.wx}
})
