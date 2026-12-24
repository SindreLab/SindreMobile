/** 未预乘的 RGBA 像素；可接受 Canvas ImageData、原生或服务端解码后的同形数据。 */
export type PixelImage = {width:number;height:number;data:Uint8Array|Uint8ClampedArray}
export type ImageLayer = {image:PixelImage;left?:number;top?:number;opacity?:number;visible?:boolean}
export type PixelEdit = {crop?:readonly [x:number,y:number,width:number,height:number];turn?:0|90|180|270;flipX?:boolean;flipY?:boolean;grayscale?:boolean;maxPixels?:number}

function checkImage(p:PixelImage) {
  if(!p || !Number.isSafeInteger(p.width)||!Number.isSafeInteger(p.height)||p.width<1||p.height<1||
    !p.data || p.data.BYTES_PER_ELEMENT!==1 || p.data.length!==p.width*p.height*4)throw new RangeError('RGBA 数据与图像尺寸不一致。')
}
function budget(width:number,height:number,limit=16_777_216) {
  if(!Number.isSafeInteger(limit)||limit<1||width*height>limit)throw new RangeError('图像超过处理预算。')
}
/** 裁剪→翻转→顺时针整角度旋转；不修改输入，不为原图复制无关区域。 */
export function editImage(image:PixelImage,options:PixelEdit={}):PixelImage {
  checkImage(image)
  const [x,y,w,h]=options.crop??[0,0,image.width,image.height],turn=options.turn??0
  if(![x,y,w,h].every(Number.isSafeInteger)||x<0||y<0||w<1||h<1||x+w>image.width||y+h>image.height
    ||![0,90,180,270].includes(turn))throw new RangeError('裁剪范围或旋转角度无效。')
  budget(w,h,options.maxPixels)
  const width=turn%180?h:w,height=turn%180?w:h,out=new Uint8ClampedArray(width*height*4)
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const a=options.flipX?w-i-1:i,b=options.flipY?h-j-1:j
    const dx=turn===90?h-1-b:turn===180?w-1-a:turn===270?b:a,dy=turn===90?a:turn===180?h-1-b:turn===270?w-1-a:b
    const s=((y+j)*image.width+x+i)*4,d=(dy*width+dx)*4
    if(options.grayscale){const v=Math.round(.2126*image.data[s]+.7152*image.data[s+1]+.0722*image.data[s+2]);out[d]=out[d+1]=out[d+2]=v}
    else {out[d]=image.data[s];out[d+1]=image.data[s+1];out[d+2]=image.data[s+2]}
    out[d+3]=image.data[s+3]
  }
  return {width,height,data:out}
}
/** 按数组顺序将图层 source-over 合成到基图；支持透明度、负偏移和隐藏，不改源图。 */
export function composeImage(base:PixelImage,layers:readonly ImageLayer[],maxPixels?:number):PixelImage {
  checkImage(base);budget(base.width,base.height,maxPixels)
  const data=new Uint8ClampedArray(base.data),{width,height}=base
  for(const layer of layers){
    if(layer.visible===false)continue
    checkImage(layer.image)
    const {image,left=0,top=0,opacity=1}=layer
    if(!Number.isSafeInteger(left)||!Number.isSafeInteger(top)||!Number.isFinite(opacity)||opacity<0||opacity>1)throw new RangeError('图层位置或透明度无效。')
    const x0=Math.max(0,-left),x1=Math.min(image.width,width-left),y0=Math.max(0,-top),y1=Math.min(image.height,height-top)
    for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
      const s=(y*image.width+x)*4,d=((y+top)*width+x+left)*4,sa=image.data[s+3]/255*opacity
      if(sa===0)continue
      const wa=data[d+3]/255*(1-sa),outAlpha=sa+wa
      for(let k=0;k<3;k++)data[d+k]=(image.data[s+k]*sa+data[d+k]*wa)/outAlpha
      data[d+3]=outAlpha*255
    }
  }
  return {width,height,data}
}
