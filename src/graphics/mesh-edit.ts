/** 纯数值三角网格操作。矩阵采用逐行的 4×4 仿射矩阵，坐标单位由宿主决定。 */
export type TriangleMesh = {positions:ArrayLike<number>;indices:ArrayLike<number>}
export type MeshEdit={matrix?:readonly number[];removeFaces?:readonly number[]}
export function editTriangleMesh(mesh:TriangleMesh,{matrix,removeFaces=[]}:MeshEdit={}){
  const {positions:p,indices:t}=mesh
  if(p.length%3||t.length%3)throw new RangeError('顶点或三角形数组长度不正确。')
  const m=matrix??[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
  if(m.length!==16||!m.every(Number.isFinite)||m[12]!==0||m[13]!==0||m[14]!==0||m[15]!==1)throw new RangeError('需要 4×4 仿射矩阵。')
  const det=m[0]*(m[5]*m[10]-m[6]*m[9])-m[1]*(m[4]*m[10]-m[6]*m[8])+m[2]*(m[4]*m[9]-m[5]*m[8])
  if(!Number.isFinite(det)||det===0)throw new RangeError('变换会压扁网格。')
  const gone=new Set(removeFaces)
  if([...gone].some(f=>!Number.isSafeInteger(f)||f<0||f>=t.length/3))throw new RangeError('要移除的面不在网格内。')
  const out=new Float64Array(p.length),indices=new Uint32Array(t.length-gone.size*3)
  for(let i=0;i<p.length;i+=3){
    const [x,y,z]=[p[i],p[i+1],p[i+2]]
    if(![x,y,z].every(Number.isFinite))throw new RangeError('顶点坐标无效。')
    out[i]=m[0]*x+m[1]*y+m[2]*z+m[3];out[i+1]=m[4]*x+m[5]*y+m[6]*z+m[7];out[i+2]=m[8]*x+m[9]*y+m[10]*z+m[11]
    if(![out[i],out[i+1],out[i+2]].every(Number.isFinite))throw new RangeError('坐标变换溢出。')
  }
  let n=0
  for(let i=0;i<t.length;i+=3){
    const a=t[i],b=t[i+1],c=t[i+2]
    if(![a,b,c].every(j=>Number.isSafeInteger(j)&&j>=0&&j<p.length/3))throw new RangeError('面引用了不存在的顶点。')
    if(!gone.has(i/3)){indices[n++]=a;indices[n++]=det<0?c:b;indices[n++]=det<0?b:c}
  }
  return {positions:out,indices}
}
