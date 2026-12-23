/** 仅用于验收的合成衬套：椭圆外圈、偏心通孔与上下倒角。无患者/产品数据。 */
const makeRing=(steps:number)=>(rx:number,ry:number,dx=0)=>Array.from({length:steps},(_,i)=>{
    const a=2*Math.PI*i/steps;return [dx+rx*Math.cos(a), ry*Math.sin(a)] as [number,number]
  })
export function partPaths(steps=48){
  const ring=makeRing(steps)
  return [{points:ring(16,11),closed:true},{points:ring(5,5,3),closed:true}]
}
export function makePart(steps=48){
  const ring=makeRing(steps), paths=partPaths(steps),outer=paths[0].points,inside=paths[1].points
  const sections=[
    {a:ring(15,10),z:-2.8},{a:outer,z:-2.1},{a:outer,z:2.1},{a:ring(15,10),z:2.8},
    {a:ring(5.7,5.7,3),z:2.8},{a:inside,z:2.1},{a:inside,z:-2.1},{a:ring(5.7,5.7,3),z:-2.8},
  ]
  const faces=2*steps*sections.length,b=new ArrayBuffer(84+50*faces),v=new DataView(b)
  v.setUint32(80,faces,true)
  let offset=84
  for(let r=0;r<sections.length;r++){
    const a=sections[r],c=sections[(r+1)%sections.length]
    for(let i=0;i<steps;i++){
      const j=(i+1)%steps
      const p=[...a.a[i],a.z],q=[...a.a[j],a.z],s=[...c.a[i],c.z],t=[...c.a[j],c.z]
      for(const tri of [[p,q,t],[p,t,s]]){
        // STL 法向量允许为零；查看器从顶点计算法向，保证各平台一致。
        offset+=12
        for(const point of tri)for(const n of point){v.setFloat32(offset,n,true);offset+=4}
        offset+=2
      }
    }
  }
  return {paths,bytes:b,faces}
}
