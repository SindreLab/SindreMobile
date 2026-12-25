import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rename, rmdir, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAIWorkspace } from '../src/ai/public.ts'
import { createWeChatModelStore } from 'sindremobile/ai/models-wechat'

const sha256=async input=>createHash('sha256').update(input).digest('hex')
const implement=fn=>a=>{Promise.resolve().then(()=>fn(a)).then(v=>a.success(v),e=>a.fail({errMsg:e.code+' '+e.message}))}
function fixture(dir){
 const calls=[]
 const fs={
   stat:implement(async({path})=>({stats:await stat(path)})),
   mkdir:implement(async({dirPath,recursive})=>{await mkdir(dirPath,{recursive})}),
   readFile:implement(async({filePath,length,position})=>{
     calls.push(['read',length,position]);const b=(await readFile(filePath)).subarray(position,position+length)
     return {data:b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)}
   }),
   writeFile:implement(async({filePath,data})=>{calls.push(['write',data.byteLength]);await writeFile(filePath,new Uint8Array(data))}),
   rename:implement(async({oldPath,newPath})=>{calls.push(['rename']);await rename(oldPath,newPath)}),
   unlink:implement(async({filePath})=>{await unlink(filePath)}),
   rmdir:implement(async({dirPath,recursive})=>{await stat(dirPath);return recursive?rm(dirPath,{recursive}):rmdir(dirPath)}),
 }
 return {runtime:{env:{USER_DATA_PATH:dir},getFileSystemManager:()=>fs},fs,calls}
}
// 微信接口适配到本机真实临时文件；覆盖跨实例和磁盘失败，不作为微信宿主或实体设备证据。
test('公开模型入口跨 workspace 读取同一真实缓存、校验篡改，且只清自己的目录',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'sm-model-store-'));t.after(()=>rm(dir,{recursive:true,force:true}))
 const {runtime,calls}=fixture(dir), original=Uint8Array.of(66,0,1,2,77).subarray(1,4), id='../路径/🦷', version='版本/2'
 const asset={id,version,license:'test',sha256:await sha256(original),size:original.length};let loads=0
 const open=()=>{const app=createAIWorkspace();app.configure({platform:'weapp',assets:createWeChatModelStore({runtime,sha256})})
   assert.equal(app.models.register({...asset,load:async()=>{loads++;return original}}).ok,true);return app}
 await writeFile(join(dir,'user-marker'),'keep')
 const a=open();assert.deepEqual((await a.models.download(id)).value,{bytes:3,cached:false})
 assert.equal(loads,1);const b=open();assert.deepEqual((await b.models.download(id)).value,{bytes:3,cached:true});assert.equal(loads,1)
 const home=join(dir,'sindremobile-ai-models-v1');const contents=await readdir(home)
 assert.equal(contents.length,1);assert.match(contents[0],/^[a-f0-9]{64}\.model$/)
 assert.deepEqual([...await readFile(join(home,contents[0]))],[0,1,2])
 assert.ok(calls.some(r=>r[0]==='read'&&r[1]===3&&r[2]===0))
 await writeFile(join(home,contents[0]),Uint8Array.of(0,2,1))
 assert.equal((await b.models.download(id)).value.cached,false);assert.equal(loads,2)
 await writeFile(join(home,contents[0]),new Uint8Array(9000))
 assert.equal((await b.models.download(id)).value.cached,false);assert.equal(loads,3)
 assert.equal((await b.models.clearCache({persistent:true})).ok,true)
 assert.equal((await b.models.clearCache({persistent:true})).ok,true)
 assert.equal(await readFile(join(dir,'user-marker'),'utf8'),'keep')
 assert.deepEqual(await readdir(dir),['user-marker'])
})
test('改名或配额失败不留下部分模型；没有文件系统时下载不拉取字节',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'sm-model-store-'));t.after(()=>rm(dir,{recursive:true,force:true}))
 const {runtime,fs}=fixture(dir), bytes=Uint8Array.of(1), asset={id:'m',version:'1',license:'test',sha256:await sha256(bytes),size:1,load:async()=>bytes}
 const w = createAIWorkspace();const assetStore=createWeChatModelStore({runtime,sha256});w.configure({platform:'weapp',assets:assetStore});w.models.register(asset)
 fs.rename=({fail})=>fail({errMsg:'rename:fail storage quota exceeded'})
 assert.equal((await w.models.download('m')).reason,'execution_failed')
 assert.deepEqual(await readdir(join(dir,'sindremobile-ai-models-v1')),[])
 const other=createAIWorkspace();other.configure({platform:'weapp',assets:createWeChatModelStore({runtime:{}})})
 other.models.register({...asset,load:()=>assert.fail('unsupported must not fetch')})
 assert.equal((await other.models.download('m')).reason,'unsupported')
 const ctrl=new AbortController();ctrl.abort();assert.equal((await w.models.download('m',{signal:ctrl.signal})).reason,'cancelled')
})
