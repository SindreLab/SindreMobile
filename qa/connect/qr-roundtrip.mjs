import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

// 独立解码器读取实际 GIF 像素，不读取 SDK 的页码内容。不读写图片或本地信令文件。
export async function qrRoundTrip(nearby,signal,role) {
 const source=await nearby.getSignalCodes(signal,role);assert.ok(source.ok)
 const {total}=source.value,images=[]
 try{for(let i=1;i<=total;i++){const page=source.value.page(i);assert.ok(page.ok);images.push(page.value.imageUri)}}
 finally{source.value.close()}
 const frames=decodeImages(images)
 const scanner=nearby.createSignalScanner(role);let got=''
 try{for(const frame of frames.reverse()){const checked=await scanner.add(frame);assert.ok(checked.ok);if(checked.value.signal)got=checked.value.signal}}
 finally{scanner.close()}
 assert.equal(got,signal);console.log(role+'：独立读码 '+total+' 页（倒序）并还原一致')
 return got
}

export function decodeImages(images){
 const python=process.env.SINDRE_TEST_PYTHON||'python3'
 const decoded=spawnSync(python,['-c',`
import base64, io, json, sys
from PIL import Image
import zxingcpp
rows=[]
for uri in json.load(sys.stdin):
    image=Image.open(io.BytesIO(base64.b64decode(uri.split(',',1)[1]))).convert('L')
    result=zxingcpp.read_barcode(image,formats=zxingcpp.BarcodeFormat.QRCode)
    if not result or not result.valid: raise SystemExit('QR frame unreadable')
    rows.append(result.text)
json.dump(rows,sys.stdout)
`],{input:JSON.stringify(images),encoding:'utf8',maxBuffer:2*1024*1024})
 assert.equal(decoded.status,0,'独立二维码读取失败；需 Pillow 及 zxing-cpp。')
 const frames=JSON.parse(decoded.stdout);assert.equal(frames.length,images.length);return frames
}
