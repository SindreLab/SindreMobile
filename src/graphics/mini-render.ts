import type { ModelPoint } from './geometry'
import { miniCamera, type MiniModel, type MiniView } from './mini-model.ts'

/** 微信节点 Canvas 提供 WebGL 1。只使用基本三角面/深度测试，不加载第二套 3D 引擎。 */
export function miniRenderer(gl:WebGLRenderingContext, model:MiniModel) {
  const vertices=`attribute vec3 aP; attribute vec3 aN;
uniform vec4 turn; uniform vec2 fit; uniform float pointSize; varying vec3 normal;
vec3 rotate3(vec3 p){float x=turn.x*p.x+turn.y*p.z;float z=-turn.y*p.x+turn.x*p.z;
return vec3(x,turn.z*p.y-turn.w*z,turn.w*p.y+turn.z*z);}
void main(){vec3 p=rotate3(aP);gl_Position=vec4(p.xy*fit,-p.z*.93,1.);gl_PointSize=pointSize;normal=rotate3(aN);}`
  const fragment=`precision mediump float; varying vec3 normal;uniform bool marking;
void main(){float l=abs(dot(normal,vec3(-.34,.48,.81)));
gl_FragColor=marking?vec4(.06,.68,.84,1.):vec4(mix(vec3(.17,.25,.34),vec3(.76,.84,.88),l),1.);}`
  const allocated:WebGLShader[]=[]
  let program:WebGLProgram|null=null,buffer:WebGLBuffer|null=null,markers:WebGLBuffer|null=null
  let disposed=false
  const dispose=()=>{if(disposed)return;disposed=true
    if(buffer)gl.deleteBuffer(buffer);if(markers)gl.deleteBuffer(markers);if(program)gl.deleteProgram(program)
    for(const shader of allocated)gl.deleteShader(shader)
  }
  const compile=(type:number,text:string)=>{
    const shader=gl.createShader(type)
    if(!shader)throw new Error('当前设备无法分配三维着色器。')
    allocated.push(shader);gl.shaderSource(shader,text);gl.compileShader(shader)
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw new Error('当前设备无法编译三维着色器。')
    return shader
  }
  try{
    const vs=compile(gl.VERTEX_SHADER,vertices), fs=compile(gl.FRAGMENT_SHADER,fragment)
    program=gl.createProgram()
    if(!program)throw new Error('当前设备无法创建三维绘制程序。')
    gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program)
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error('当前设备无法连接三维绘制程序。')
    buffer=gl.createBuffer();markers=gl.createBuffer()
    if(!buffer||!markers)throw new Error('当前设备三维缓冲区不足。')
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,model.data,gl.STATIC_DRAW)
    if(gl.getError()!==gl.NO_ERROR)throw new Error('当前设备无法容纳该模型。')
    const p=gl.getAttribLocation(program,'aP'),n=gl.getAttribLocation(program,'aN')
    const turn=gl.getUniformLocation(program,'turn'),fit=gl.getUniformLocation(program,'fit')
    const marking=gl.getUniformLocation(program,'marking'),size=gl.getUniformLocation(program,'pointSize')
    const markerData=new Float32Array(6)
    return {dispose,draw(view:MiniView,width:number,height:number,points:readonly ModelPoint[]=[],dark=false,dpr=1) {
      if(disposed||width<=0||height<=0)return
      if(gl.isContextLost())throw new Error('三维绘制已中断，请重试。')
      const c=miniCamera(view,width,height)
      gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight)
      if(dark)gl.clearColor(.11,.14,.17,1);else gl.clearColor(.94,.95,.96,1)
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.useProgram(program)
      gl.uniform4f(turn,c.cy,c.sy,c.cp,c.sp);gl.uniform2f(fit,c.sx,c.syScreen)
      gl.uniform1f(size,7*dpr);gl.uniform1i(marking,0)
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(p);gl.enableVertexAttribArray(n)
      gl.vertexAttribPointer(p,3,gl.FLOAT,false,24,0);gl.vertexAttribPointer(n,3,gl.FLOAT,false,24,12)
      gl.drawArrays(gl.TRIANGLES,0,model.count*3)
      if(points.length){
        const count=Math.min(points.length,2)
        for(let j=0;j<count;j++)for(let a=0;a<3;a++) markerData[j*3+a]=(points[j][a]-model.center[a])/model.radius
        gl.disable(gl.DEPTH_TEST);gl.uniform1i(marking,1);gl.disableVertexAttribArray(n);gl.vertexAttrib3f(n,0,0,0)
        gl.bindBuffer(gl.ARRAY_BUFFER,markers);gl.bufferData(gl.ARRAY_BUFFER,markerData,gl.DYNAMIC_DRAW)
        gl.vertexAttribPointer(p,3,gl.FLOAT,false,0,0)
        if(count===2)gl.drawArrays(gl.LINES,0,2)
        gl.drawArrays(gl.POINTS,0,count)
      }
    }}
  }catch(error){dispose();throw error}
}
