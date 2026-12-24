import { binaryFacetCount, checkSTLBudget, copyBinaryFacets, type STLEdit } from './portable-stl.ts'
import { editTriangleMesh } from './mesh-edit'
import { inspectSTL } from './stl-source'

/** 二进制与移动端共享定长处理，文本使用官方 STLLoader/STLExporter。返回独立的二进制副本，不写原文件、不下载或上传模型。 */
export async function editSTL(bytes:ArrayBuffer,options:STLEdit={}):Promise<ArrayBuffer> {
  checkSTLBudget(bytes,options.maxBytes)
  const count=binaryFacetCount(bytes)
  if(count!==null)return copyBinaryFacets(bytes,count,options)
  inspectSTL(bytes)
  const [{STLLoader},{STLExporter},{BufferGeometry,BufferAttribute,Mesh,MeshBasicMaterial}]=await Promise.all([
    import('three/addons/loaders/STLLoader.js'),import('three/addons/exporters/STLExporter.js'),import('three')])
  const input=new STLLoader().parse(bytes),output=new BufferGeometry()
  try{
    const points=input.getAttribute('position')
    if(!points?.count||points.count%3)throw new RangeError('STL 没有可编辑的三角形。')
    const seq=Uint32Array.from({length:points.count},(_,i)=>i)
    const edited=editTriangleMesh({positions:points.array,indices:seq},options)
    if(!edited.indices.length)throw new RangeError('不能将空网格保存为 STL。')
    const encoded=new Float32Array(edited.positions)
    if(!encoded.every(Number.isFinite))throw new RangeError('坐标超出 STL 精度范围。')
    output.setAttribute('position',new BufferAttribute(encoded,3))
    output.setIndex(new BufferAttribute(edited.indices,1))
    const material=new MeshBasicMaterial(),copy=new Mesh(output,material)
    try {
      const result=new STLExporter().parse(copy,{binary:true})
      return result.buffer.slice(result.byteOffset,result.byteOffset+result.byteLength) as ArrayBuffer
    }finally{material.dispose()}
  }finally{input.dispose();output.dispose()}
}
