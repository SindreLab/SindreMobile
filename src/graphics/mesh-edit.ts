/** 纯三角网格。仿射矩阵为行优先，长度单位随输入，不隐含毫米。 */
export type TriangleMesh = { positions: ArrayLike<number>; indices: ArrayLike<number> }
/** 以原模型坐标为中心的拖拽笔刷。中心顶点移动 offset，半径边缘平滑衰减到零。 */
export type MeshBrush = {
  center: readonly [number, number, number]
  radius: number
  offset: readonly [number, number, number]
}
export type MeshEdit = { matrix?: readonly number[]; removeFaces?: readonly number[]; brush?: MeshBrush }
const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1] as const

/** 数值编辑与流式二进制编辑共用；一次选择的面号永远指向原输入。 */
export function prepareMeshEdit(count: number, {matrix = identity, removeFaces = [], brush}: MeshEdit) {
  const m = matrix
  if (m.length !== 16 || !m.every(Number.isFinite) || m[12] !== 0 || m[13] !== 0 || m[14] !== 0 || m[15] !== 1)
    throw new RangeError('需要 4×4 仿射矩阵。')
  const det = m[0]*(m[5]*m[10]-m[6]*m[9]) - m[1]*(m[4]*m[10]-m[6]*m[8]) + m[2]*(m[4]*m[9]-m[5]*m[8])
  if (!Number.isFinite(det) || det === 0) throw new RangeError('变换会压扁网格。')
  if (brush !== undefined) {
    const vec = (v: ArrayLike<number> | undefined) => v?.length === 3 &&
      Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])
    if (!brush || !vec(brush.center) || !vec(brush.offset) || !Number.isFinite(brush.radius) || brush.radius <= 0)
      throw new RangeError('笔刷需要有限的三维中心、位移和正半径。')
  }
  const gone = new Set(removeFaces)
  for (const f of gone)
    if (!Number.isSafeInteger(f) || f < 0 || f >= count) throw new RangeError('要移除的面不在网格内。')
  const transform = (x: number, y: number, z: number, output: Float32Array | Float64Array, at: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new RangeError('顶点坐标无效。')
    if (brush) {
      const {center, radius, offset} = brush
      const distance = Math.hypot(x-center[0], y-center[1], z-center[2])
      if (distance < radius) {
        const t = 1 - distance / radius
        const weight = t*t*(3-2*t)
        // 只由原坐标决定；STL 中重合但分别存储的顶点不会沿面法向被拉开。
        x += weight*offset[0]; y += weight*offset[1]; z += weight*offset[2]
      }
    }
    output[at] = m[0]*x + m[1]*y + m[2]*z + m[3]
    output[at+1] = m[4]*x + m[5]*y + m[6]*z + m[7]
    output[at+2] = m[8]*x + m[9]*y + m[10]*z + m[11]
    if (!Number.isFinite(output[at]) || !Number.isFinite(output[at+1]) || !Number.isFinite(output[at+2]))
      throw new RangeError('坐标变换溢出。')
  }
  return {gone, mirrored: det < 0, transform}
}

/** 输出新的坐标和三角面；镜像时调整面绕向，不改变原数据。 */
export function editTriangleMesh(mesh: TriangleMesh, options: MeshEdit = {}) {
  const {positions: p, indices: t} = mesh
  if (p.length % 3 || t.length % 3) throw new RangeError('顶点或三角形数组长度不正确。')
  const {gone, mirrored, transform} = prepareMeshEdit(t.length / 3, options)
  const out = new Float64Array(p.length), indices = new Uint32Array(t.length - gone.size*3)
  for (let i=0; i<p.length; i+=3) transform(p[i], p[i+1], p[i+2], out, i)
  let n=0
  for (let i=0; i<t.length; i+=3) {
    const a=t[i], b=t[i+1], c=t[i+2]
    if (![a,b,c].every(j => Number.isSafeInteger(j) && j>=0 && j<p.length/3)) throw new RangeError('面引用了不存在的顶点。')
    if (!gone.has(i/3)) { indices[n++]=a; indices[n++]=mirrored?c:b; indices[n++]=mirrored?b:c }
  }
  return {positions:out, indices}
}
