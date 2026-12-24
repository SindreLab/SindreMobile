// 通用 JS 发件接口 → 产品 Java/Apple 客户端 → 标准 Node HTTPS 收件服务，一律使用一次性密钥与回环地址。
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {createReadStream} from 'node:fs'
import {open as openFile} from 'node:fs/promises'
import {createHash,randomBytes} from 'node:crypto'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {nearby,configureNativeHttps} from '../../src/connect/index.ts'
import {createLocalReceiver} from '../../src/connect/receiver.ts'
import {startLocalHttpsReceiver} from '../../src/connect/https-host.mjs'

export async function exerciseOutgoing({native,identity,recipient,dir,disk,chunks,size,digest}) {
  let accepts=true,queries=0,stored=0,openCount=0,active,pending,progress=()=>{},exit;
  const sig=new AbortController(),picked=join(dir,'selected-example.bin'),file={name:'example.bin',size,path:pathToFileURL(picked).href}
  const fd=await openFile(picked,'wx',0o600);try{for(const x of chunks())await fd.write(x)}finally{await fd.close()}
  const peerServer=await startLocalHttpsReceiver({createReceiver:createLocalReceiver,address:'127.0.0.1',port:0,
    identity:recipient,peer:identity,cacheDirectory:disk,confirmListen:()=>true,signal:sig.signal,
    confirm:r=>{queries++;assert.deepEqual(r.files.map(v=>v.name),[file.name]);return accepts},
    onStored:async v=>{assert.equal(v.name,file.name);assert.equal(v.size,size);assert.equal(v.integrity,'sha256')
      const hash=createHash('sha256');for await(const x of createReadStream(v.path))hash.update(x);assert.equal(hash.digest('hex'),digest);stored++}})
  function rpc(...parts){if(process.env.SINDRE_LOCAL_QA==='status')console.log('合成夹具操作',parts[0]);return new Promise((ok,no)=>{assert.equal(pending,undefined);pending={ok,no};active.stdin.write(parts.map(x=>Buffer.from(String(x)).toString('base64')).join('\t')+'\n')})}
  const bridge={
    available:()=>true,foreground:()=>true,permission:async()=>{throw Error('loopback')},onBackground:()=>()=>{},
    randomBytes:n=>new Uint8Array(randomBytes(n)),getIdentity:async()=>identity,
    sender:{
      async open(id,ip,port,pem,fp){assert.equal(ip,'127.0.0.1');assert.equal(port,peerServer.port);assert.equal(pem,recipient.certificate)
        const child=spawn(native.bin,[...native.args,'send',String(port),picked],{stdio:['pipe','pipe','inherit']});active=child;exit=once(child,'exit')
        const ready=new Promise((ok,no)=>{pending={ok,no};child.once('error',no)})
        createInterface({input:child.stdout}).on('line',line=>{
          const [kind,a,b,c]=line.split('\t').map(v=>Buffer.from(v,'base64').toString())
          if(process.env.SINDRE_LOCAL_QA==='status' && ['ready','reply','error'].includes(kind))console.log('合成夹具',kind,kind==='reply'?[a,Number(c)]:[]);
          if(kind==='open'){openCount++;return}if(kind==='progress'){progress(id,Number(a));return}
          if(!['ready','reply','error'].includes(kind))return; // JVM 的启动诊断不属于夹具帧。
          const req=pending;pending=undefined;if(kind==='ready')req?.ok();else if(kind==='reply')req?.ok({status:Number(a),json:b,bytes:Number(c)});
          else req?.no(Error('Native send failed'))})
        exit.then(([code,signal])=>{if(process.env.SINDRE_LOCAL_QA==='status')console.log('夹具退出',code,signal);const old=pending;pending=undefined;old?.no(Error('Native sender exited'))})
        await ready
      },
      prepare:(_id,json)=>rpc('offer',json),upload:(_id,s,t,uri,n)=>{assert.equal(uri,file.path);return rpc('upload',s,t,n)},
      close:async()=>{if(active?.exitCode===null){active.stdin.end();await exit}active=undefined},progress:fn=>{progress=fn;return()=>{progress=()=>{}}},
    },
  }
  try{
    configureNativeHttps(bridge)
    const opts={label:identity.label,to:{...recipient,address:'127.0.0.1',port:peerServer.port},signal:sig.signal,confirm:()=>true,sha256:digest}
    assert.equal((await nearby.sendDocument(file,{...opts,confirm:()=>false})).reason,'cancelled');assert.equal(queries,0)
    accepts=false
    assert.deepEqual(await nearby.sendDocument(file,opts),{ok:true,value:{state:'declined',bytes:0}});assert.equal(queries,1);assert.equal(openCount,0)
    accepts=true;const events=[]
    const delivered=await nearby.sendDocument(file,{...opts,onProgress:n=>events.push(n)})
    assert.deepEqual(delivered,{ok:true,value:{state:'received',bytes:size}});assert.equal(stored,1)
    assert.equal(openCount,1);assert.ok(events.length>0);assert.ok(events.every(v=>v>0&&v<=size))
    console.log('产品发件方向：双方同意后才打开所选文件；13,104,273 字节 SHA-256 与独立收件端一致；远端拒绝不读取。')
  }finally{sig.abort();peerServer.close();if(active?.exitCode===null)active.kill()}
}
