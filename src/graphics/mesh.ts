import type { TriangleMesh } from './mesh-edit.ts'
import { binaryFacetCount, writeBinaryFacet } from './portable-stl.ts'

export { editTriangleMesh } from './mesh-edit.ts'
export { editPortableSTL as editBinarySTL } from './portable-stl.ts'
export type { TriangleMesh, MeshEdit, MeshBrush } from './mesh-edit.ts'

type Operation = 'union' | 'subtract' | 'intersect'
type Operand = TriangleMesh | ArrayBuffer
type IndexedMesh = { positions: Float64Array; indices: Uint32Array }
export type MeshBooleanOptions = {
  /** 两输入合计及输出各自的三角面上限；不代表内核的峰值内存。 */
  maxFaces?: number
}

/** 返回类型跟随左操作数。实体交/差的数学结果为空时返回 null，不写出空 STL。 */
export interface MeshBoolean {
  (operation: Operation, left: ArrayBuffer, right: Operand, options?: MeshBooleanOptions): ArrayBuffer | null
  (operation: Operation, left: TriangleMesh, right: Operand, options?: MeshBooleanOptions): IndexedMesh | null
  (operation: Operation, left: Operand, right: Operand, options?: MeshBooleanOptions): IndexedMesh | ArrayBuffer | null
}

// Manifold 的公开双精度接口；仅使用工厂的宿主装入引擎。
type Mesh64 = {
  numProp: number; vertProperties: Float64Array; triVerts: Uint32Array
  mergeFromVert: Uint32Array; mergeToVert: Uint32Array
}
interface Solid<M extends Mesh64> {
  add(other: this): this
  subtract(other: this): this
  intersect(other: this): this
  status(): string
  numTri(): number
  isEmpty(): boolean
  volume(): number
  getMesh64(): M
  delete(): void
}
interface MeshKernel<M extends Mesh64, S extends Solid<M>> {
  setup(): void
  Mesh64: new(options: { numProp: number; vertProperties: Float64Array; triVerts: Uint32Array }) => M
  Manifold: new(mesh: M) => S
}

function faceCount(input: Operand): number {
  if (input instanceof ArrayBuffer) {
    const n = binaryFacetCount(input)
    if (!n) throw new RangeError('实体布尔需要完整、非空的二进制 STL。')
    return n
  }
  if (!input || !Number.isSafeInteger(input.positions?.length) || !Number.isSafeInteger(input.indices?.length) ||
      input.positions.length <= 0 || input.positions.length % 3 || input.indices.length <= 0 || input.indices.length % 3)
    throw new RangeError('需要非空的三角网格，positions 和 indices 每三项为一组。')
  return input.indices.length / 3
}

function closed(indices: Uint32Array): boolean {
  // 计数而非只算边方向之和：两套重复面也会互相抵消，但不是单一闭合网格。
  const edges = new Map<string, number>()
  for (let t=0; t<indices.length; t+=3) for (let k=0; k<3; k++) {
    const a=indices[t+k], b=indices[t+(k+1)%3]
    const key=a<b?a+','+b:b+','+a, bit=a<b?1:2, seen=edges.get(key) ?? 0
    if (a===b || (seen & bit)) return false
    edges.set(key, seen | bit)
  }
  for (const e of edges.values()) if (e!==3) return false
  return true
}

/** 数值网格保留显式拓扑；未闭合的拆点网格与 STL 仅按完全相同坐标尝试焊接。 */
function indexed(input: Operand, count: number, weld=false): IndexedMesh {
  const bytes=input instanceof ArrayBuffer?new DataView(input):undefined
  const mesh=input instanceof ArrayBuffer?undefined:input
  const positions: number[] = [], ids=new Map<string|number,number>(), indices=new Uint32Array(count*3)
  for (let i=0; i<indices.length; i++) {
    let x:number,y:number,z:number,key:string|number
    if (bytes) {
      const p=96+Math.floor(i/3)*50+(i%3)*12
      x=bytes.getFloat32(p,true); y=bytes.getFloat32(p+4,true); z=bytes.getFloat32(p+8,true)
      key=x+','+y+','+z
    } else {
      const v=mesh!.indices[i]
      if (!Number.isSafeInteger(v) || v<0 || v>=mesh!.positions.length/3) throw new RangeError('面引用了不存在的顶点。')
      x=mesh!.positions[v*3]; y=mesh!.positions[v*3+1]; z=mesh!.positions[v*3+2]; key=weld?x+','+y+','+z:v
    }
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new RangeError('实体包含非有限坐标。')
    let id=ids.get(key)
    if (id===undefined) {id=positions.length/3;ids.set(key,id);positions.push(x,y,z)}
    indices[i]=id
  }
  if (!closed(indices)) {
    if (!bytes && !weld) return indexed(input,count,true)
    throw new RangeError('实体未闭合，或存在重复面/不一致的三角面方向。')
  }
  return {positions:Float64Array.from(positions),indices}
}

/** 同一点可能带多个顶点属性。按引擎给出的顶点对应表合并，不能仅凭空间距离合并相邻实体。 */
function geometry(mesh: Mesh64): IndexedMesh {
  const n=mesh.vertProperties.length/mesh.numProp, parent=Uint32Array.from({length:n},(_,i)=>i)
  const find=(v:number) => {while (parent[v]!==v) {parent[v]=parent[parent[v]];v=parent[v]}return v}
  for (let i=0;i<mesh.mergeFromVert.length;i++) parent[find(mesh.mergeFromVert[i])]=find(mesh.mergeToVert[i])
  const ids=new Map<number,number>(), positions:number[]=[], indices=new Uint32Array(mesh.triVerts.length)
  for (let j=0;j<indices.length;j++) {
    const v=find(mesh.triVerts[j]);let id=ids.get(v)
    if (id===undefined) {
      id=positions.length/3;ids.set(v,id)
      const p=v*mesh.numProp;positions.push(mesh.vertProperties[p],mesh.vertProperties[p+1],mesh.vertProperties[p+2])
    }
    indices[j]=id
  }
  return {positions:Float64Array.from(positions),indices}
}

function binary(mesh: IndexedMesh): ArrayBuffer {
  const faces=mesh.indices.length/3, buffer=new ArrayBuffer(84+faces*50), view=new DataView(buffer), tri=new Float32Array(9)
  view.setUint32(80,faces,true)
  for (let f=0;f<faces;f++) {
    for (let i=0;i<9;i++) tri[i]=mesh.positions[3*mesh.indices[3*f+Math.floor(i/3)]+i%3]
    // 新补出的面没有原 STL 材质映射，不冒用旧文件头或面属性。
    writeBinaryFacet(view,84+f*50,tri,0)
  }
  return buffer
}

/** 注入官方 manifold-3d 模块一次。基础入口不静态加载 WASM，所有内核实体在操作结束时释放。 */
export function createMeshBoolean<M extends Mesh64,S extends Solid<M>>(kernel: MeshKernel<M,S>): MeshBoolean {
  if (!kernel || typeof kernel.setup!=='function') throw Object.assign(new TypeError('请提供已加载的 manifold-3d 模块。'),{code:'unsupported'})
  kernel.setup()
  if (typeof kernel.Mesh64!=='function' || typeof kernel.Manifold!=='function') throw Object.assign(new TypeError('需要支持 Mesh64 的实体布尔内核。'),{code:'unsupported'})

  const operate=(operation:Operation,left:Operand,right:Operand,{maxFaces=50_000}:MeshBooleanOptions={}) => {
    if (operation!=='union' && operation!=='subtract' && operation!=='intersect') throw new RangeError('未知实体布尔操作。')
    if (!Number.isSafeInteger(maxFaces) || maxFaces<=0) throw new RangeError('面数预算必须为正整数。')
    const n=faceCount(left), m=faceCount(right)
    if (n+m>maxFaces) throw new RangeError('实体布尔输入超过 maxFaces。')
    const owned:S[]=[]
    const solid=(input:Operand,count:number) => {
      const mesh=indexed(input,count)
      const body=new kernel.Manifold(new kernel.Mesh64({numProp:3,vertProperties:mesh.positions,triVerts:mesh.indices}))
      owned.push(body)
      const status=body.status()
      if (status!=='NoError' || body.isEmpty() || !(body.volume()>0)) throw new RangeError('需要闭合、向外定向且正体积的实体：'+status)
      return body
    }
    try {
      const a=solid(left,n), b=solid(right,m)
      const result=operation==='union'?a.add(b):operation==='subtract'?a.subtract(b):a.intersect(b)
      owned.push(result)
      const status=result.status()
      if (status!=='NoError') throw new RangeError('实体布尔内核未能构造结果：'+status)
      if (result.isEmpty()) return null
      if (result.numTri()>maxFaces) throw new RangeError('实体布尔输出超过 maxFaces。')
      const output=geometry(result.getMesh64())
      if (!(left instanceof ArrayBuffer)) return output
      const stl=binary(output)
      // STL 将坐标量化成 float32；重新读回，拒绝因量化塌陷而不再表示闭合实体的文件。
      solid(stl,output.indices.length/3)
      return stl
    } finally { for (let i=owned.length-1;i>=0;i--) owned[i].delete() }
  }
  return operate as MeshBoolean
}
