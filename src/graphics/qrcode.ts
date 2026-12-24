import type QRFactory from 'qrcode-generator'
import {capabilityFailure,type Result} from '../platform/capability.ts'

export type QRCodeOptions={correction?:'L'|'M'|'Q'|'H';scale?:number;quietZone?:number}
export type QRCodeImage={width:number;moduleCount:number;imageUri:string;svg:string;modules:readonly (readonly boolean[])[]}
/** 复用唯一 QR 编码器。将 UTF-8 字节传给官方 Byte 模式，不污染全局 stringToBytes。 */
function makeCode(factory:typeof QRFactory,text:string, options:QRCodeOptions={}){
  const {correction='M',scale=4,quietZone=4}=options
  if(typeof text!=='string'||!text||text.length>4096||!['L','M','Q','H'].includes(correction)||
    !Number.isSafeInteger(scale)||scale<1||scale>16||!Number.isSafeInteger(quietZone)||quietZone<4||quietZone>16)
    throw new RangeError('二维码参数无效。')
  const escaped=encodeURIComponent(text), bytes=escaped.replace(/%([A-F0-9]{2})/g,(_,b)=>String.fromCharCode(parseInt(b,16)))
  if(bytes.length>2048)throw new RangeError('二维码内容过长。')
  const code=factory(0,correction);code.addData(bytes,'Byte');code.make()
  const moduleCount=code.getModuleCount(),margin=quietZone*scale
  return {code,moduleCount,margin,scale,width:(moduleCount+2*quietZone)*scale}
}
/** LAN 与普通二维码共用编码路径，批量配对页不需要生成额外 SVG/矩阵。 */
export function renderQrImage(factory:typeof QRFactory,text:string){
  const {code,scale,margin,width}=makeCode(factory,text)
  return {width,imageUri:code.createDataURL(scale,margin)}
}
export function renderQRCode(factory:typeof QRFactory,text:string,options:QRCodeOptions={}):QRCodeImage{
  const {code,moduleCount,margin,scale,width}=makeCode(factory,text,options)
  return {width,moduleCount,imageUri:code.createDataURL(scale,margin),
    svg:code.createSvgTag({cellSize:scale,margin,scalable:true}),
    modules:Object.freeze(Array.from({length:moduleCount},(_,row)=>Object.freeze(Array.from({length:moduleCount},(_,col)=>code.isDark(row,col)))))}
}
/** 仅在调用时装载既有二维码库；不联网、不打开内容、不申请相机权限。 */
export const qrcode={async generate(text:string,options?:QRCodeOptions):Promise<Result<QRCodeImage>>{
  try{const {default:factory}=await import('qrcode-generator');return {ok:true,value:renderQRCode(factory,text,options)}}
  catch{return capabilityFailure('qrcode.generate','local','unavailable','二维码参数无效、内容过长或编码器不可用。')}
}}
