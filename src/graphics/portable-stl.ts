import { prepareMeshEdit, type MeshEdit } from './mesh-edit.ts'

/** 输入已由宿主读取；maxBytes 限制此次编辑的输入和输出大小，默认 64 MiB。 */
export type STLEdit = MeshEdit & { maxBytes?: number }
export function checkSTLBudget(bytes: ArrayBuffer, maxBytes = 64 * 1024 * 1024) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw new RangeError('STL 字节预算无效。')
  if (bytes.byteLength > maxBytes) throw new RangeError('STL 超过字节预算，可在确认设备内存后调整 maxBytes。')
}

/** 以固定面记录长度核对格式；不能仅看 solid 前缀，合法二进制头也可能以 solid 开始。 */
export function binaryFacetCount(bytes: ArrayBuffer): number | null {
  if (bytes.byteLength < 84) return null
  const count = new DataView(bytes).getUint32(80, true)
  return 84 + count*50 === bytes.byteLength ? count : null
}

/** 写入一个新建/编辑后的三角面，重新计算最终 float32 法向。 */
export function writeBinaryFacet(target: DataView, to: number, triangle: Float32Array, attribute: number) {
  // 用最终写入的 float32 顶点重算法向，非均匀缩放和镜像也正确。退化面保留，法向置零。
  const ux=triangle[3]-triangle[0], uy=triangle[4]-triangle[1], uz=triangle[5]-triangle[2]
  const vx=triangle[6]-triangle[0], vy=triangle[7]-triangle[1], vz=triangle[8]-triangle[2]
  const x=uy*vz-uz*vy, y=uz*vx-ux*vz, z=ux*vy-uy*vx
  const length = Math.hypot(x,y,z)
  target.setFloat32(to,length ? x/length : 0,true)
  target.setFloat32(to+4,length ? y/length : 0,true)
  target.setFloat32(to+8,length ? z/length : 0,true)
  for (let j=0; j<9; j++) target.setFloat32(to+12+j*4,triangle[j],true)
  target.setUint16(to+48,attribute,true)
}

/** 内存中的已知长度二进制 STL -> 新副本。保留 80 字节描述和保留面的两字节属性。 */
export function copyBinaryFacets(bytes: ArrayBuffer, count: number, options: STLEdit): ArrayBuffer {
  const {gone, mirrored, transform} = prepareMeshEdit(count, options)
  if (!count || gone.size === count) throw new RangeError('不能将空网格保存为 STL。')
  const out = new ArrayBuffer(84 + (count-gone.size)*50)
  const source = new DataView(bytes), target = new DataView(out), triangle = new Float32Array(9)
  new Uint8Array(out,0,80).set(new Uint8Array(bytes,0,80))
  target.setUint32(80,count-gone.size,true)
  let to=84
  for (let face=0, from=84; face<count; face++, from+=50) {
    if (gone.has(face)) continue
    for (let k=0; k<3; k++) {
      const pos = from + 12 + k*12, dst = (mirrored && k !== 0 ? 3-k : k)*3
      transform(source.getFloat32(pos,true),source.getFloat32(pos+4,true),source.getFloat32(pos+8,true),triangle,dst)
    }
    writeBinaryFacet(target,to,triangle,source.getUint16(from+48,true))
    to+=50
  }
  return out
}

/** 无需图形引擎或文件权限。传入二进制 STL 的 ArrayBuffer 即可在移动端生成新副本。 */
export async function editPortableSTL(bytes: ArrayBuffer, options: STLEdit = {}): Promise<ArrayBuffer> {
  checkSTLBudget(bytes, options.maxBytes)
  const count = binaryFacetCount(bytes)
  if (count !== null) return copyBinaryFacets(bytes,count,options)
  const b = new Uint8Array(bytes)
  let i=0
  if (b[0]===0xef && b[1]===0xbb && b[2]===0xbf) i=3
  while (i<b.length && [9,10,13,32].includes(b[i])) i++
  if (!b.subarray(0,84).includes(0) && b[i]===115 && b[i+1]===111 && b[i+2]===108 && b[i+3]===105 && b[i+4]===100 && [9,10,13,32].includes(b[i+5])) {
    throw Object.assign(new Error('当前平台可编辑二进制 STL；文本 STL 请先导出为二进制，或在 H5 中处理。'),{code:'unsupported_format'})
  }
  throw new RangeError('STL 文件不完整，或面数与字节长度不符。')
}
