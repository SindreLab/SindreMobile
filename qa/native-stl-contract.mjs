// 用真实 React 的组件生命周期驱动适配器；原生控件、GPU 和手势事件是替身，不代替移动端实机。
import assert from 'node:assert/strict'
import { mkdtempSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url)), tool=process.argv[2]
assert.ok(tool,'用法：node qa/native-stl-contract.mjs <安装 React 19、react-test-renderer、esbuild 的独立 QA 目录>')
const dep=resolve(tool,'node_modules'),req=createRequire(resolve(tool,'package.json')), tmp=mkdtempSync(join(tmpdir(),'sm-native-stl-contract-'))
const {createElement:h,act}=req('react'),{create}=req('react-test-renderer'),{build}=req('esbuild')
const path=join(tmp,'native.cjs'),wait=n=>new Promise(resolve=>setTimeout(resolve,n))
globalThis.IS_REACT_ACT_ENVIRONMENT=true
globalThis.requestAnimationFrame=f=>setTimeout(f,1);globalThis.cancelAnimationFrame=clearTimeout
const gl=()=>{
  const g={drawingBufferWidth:600,drawingBufferHeight:400,frames:0,deleted:0,
    createShader:()=>({}),createProgram:()=>({}),createBuffer:()=>({}),getShaderParameter:()=>true,getProgramParameter:()=>true,
    getError:()=>0,NO_ERROR:0,getAttribLocation:()=>1,getUniformLocation:()=>({}),isContextLost:()=>false,
    deleteBuffer(){g.deleted++},endFrameEXP(){g.frames++}}
  for(const name of ['shaderSource','compileShader','attachShader','linkProgram','bindBuffer','bufferData','useProgram','flush','viewport','clearColor','clear','enable','disable','uniform4f','uniform2f','uniform1f','uniform1i','enableVertexAttribArray','disableVertexAttribArray','vertexAttribPointer','vertexAttrib3f','drawArrays','deleteProgram','deleteShader'])g[name]=()=>{}
  return g
}
function fixture(){
  const out=new ArrayBuffer(184),v=new DataView(out);v.setUint32(80,2,true)
  const triangles=[[-1,-1,0,1,-1,0,1,1,0],[-1,-1,0,1,1,0,-1,1,0]]
  triangles.forEach((t,i)=>t.forEach((x,j)=>v.setFloat32(84+i*50+12+j*4,x,true)));return out
}
try{
  symlinkSync(dep,join(tmp,'node_modules'),process.platform==='win32'?'junction':'dir')
  await build({entryPoints:[join(root,'src/graphics/native-stl-viewer.tsx')],platform:'node',target:'node22',format:'cjs',
    outfile:path,jsx:'automatic',bundle:true,external:['react','react/jsx-runtime'],
    plugins:[{name:'controlled-mobile-shell',setup(b){
      b.onResolve({filter:/^react-native$|ui\/index\.native$|theme\/native-tokens\.json$/},a=>({path:a.path,namespace:'mock'}))
      b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='react-native'?
        "exports.View='MockView';exports.Text='MockText';exports.useColorScheme=()=> 'light';exports.StyleSheet={absoluteFill:{},create:x=>x}":
        a.path.includes('/ui/')?"exports.Action='MockAction'":"module.exports={light:{field:'#fff',muted:'#333'},dark:{field:'#222',muted:'#ddd'}}"}))
    }}]})
  const {createNativeSTLViewer}=createRequire(path)(path),Canvas=props=>h('TestSurface',props)
  const View=createNativeSTLViewer(Canvas),bytes=fixture(),dist=[]
  let app
  await act(async()=>{app=create(h(View,{src:bytes,measure:true,onMeasure:v=>dist.push(v)}))})
  const surface=()=>app.root.findByType('TestSurface')
  const find=p=>app.root.findAll(x=>x.type==='MockView'&&x.props[p])[0]
  const g=gl()
  await act(async()=>{surface().props.onContextCreate(g);find('onLayout').props.onLayout({nativeEvent:{layout:{width:300,height:200}}})})
  assert.ok(g.frames>0,'原生帧必须显式提交');const idle=g.frames;await act(async()=>{await wait(12)});assert.equal(g.frames,idle)
  const click=label=>app.root.findAllByType('MockAction').find(x=>x.props.children===label).props.onPress()
  await act(async()=>{click('测距')})
  const event=(x,y)=>({nativeEvent:{locationX:x,locationY:y,touches:[{locationX:x,locationY:y,pageX:x,pageY:y}]}})
  for(const [x,y] of [[150,100],[160,106]])await act(async()=>{const v=find('onResponderGrant').props;v.onResponderGrant(event(x,y));v.onResponderRelease(event(x,y));await wait(5)})
  assert.equal(dist.length,1);assert.ok(dist[0].distance>0);assert.equal(dist[0].from[2],0);assert.equal(dist[0].to[2],0)
  await act(async()=>{click('返回旋转')})
  await act(async()=>{const v=find('onResponderGrant').props;v.onResponderGrant(event(100,80));v.onResponderMove(event(130,92));v.onResponderRelease(event(130,92));await wait(5)})
  assert.ok(g.frames>idle);await act(async()=>{app.update(h(View,{src:'file:///not-automatically-read'}))})
  assert.equal(app.root.findAllByType('TestSurface').length,0);assert.ok(g.deleted>=2);assert.match(JSON.stringify(app.toJSON()),/配置文件读取方法/)
  const calls=[];const Delayed=createNativeSTLViewer(Canvas,{readSource:(uri,o)=>new Promise(resolve=>calls.push({uri,...o,resolve}))})
  await act(async()=>{app.update(h(Delayed,{src:'first',maxBytes:256}))})
  await act(async()=>{app.update(h(Delayed,{src:'second',maxBytes:256}))})
  assert.equal(calls.length,2);assert.equal(calls[0].signal.aborted,true);assert.equal(calls[1].maxBytes,256)
  await act(async()=>{calls[0].resolve(bytes);await wait(0)});assert.equal(app.root.findAllByType('TestSurface').length,0)
  await act(async()=>{calls[1].resolve(bytes);await wait(0)});assert.equal(app.root.findAllByType('TestSurface').length,1)
  await act(async()=>{app.update(h(Delayed,{src:'exceeds',maxBytes:100}))});await act(async()=>{calls.at(-1).resolve(bytes);await wait(0)})
  assert.equal(app.root.findAllByType('TestSurface').length,0);assert.match(JSON.stringify(app.toJSON()),/上限|预算/)
  await act(async()=>{app.unmount()})
  console.log(JSON.stringify({react:req('react/package.json').version,endFrame:g.frames,noIdleFrames:true,measured:dist[0].distance,buffersDisposed:g.deleted,staleReadIgnored:true,bytesLimit:true,physicalDevice:false}))
}finally{rmSync(tmp,{recursive:true,force:true})}
