// Android 平台的 Java HTTPS/HTTP/文件代码与真正的标准发送端；不把 JVM、stdin 事件桥算作 Android APK/真机。
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {createHash, randomBytes, X509Certificate} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {mkdtemp,mkdir,readFile,readdir,rm} from 'node:fs/promises'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {configureNativeHttps,nearby} from '../src/connect/index.ts'
import {sendLocalHttpsFile} from '../src/connect/https-host.mjs'

const apple=process.argv[2]==='apple'
if(apple && process.platform!=='darwin')throw Error('iOS 原生核对需要 Apple Network、Security 和 Xcode；本机不能代测。')
const source=process.env.SINDRE_NANOHTTPD_SOURCE
if(!apple&&!source)throw Error('请使用 README 指定的 NanoHTTPD 2.3.1 源码设置 SINDRE_NANOHTTPD_SOURCE。不会自动下载依赖。')
const sha=b=>createHash('sha256').update(b).digest('hex')
// 上游原文件某些下载器额外附加空行；仅折叠末尾换行，不改变源码。
const normalized=apple?'':(await readFile(source,'utf8')).trimEnd()+'\n'
if(!apple&&sha(normalized)!=='d326e45ee0ed1e465af59510fbffc044413a9c05bede470d83d8ba2b0b37c923')throw Error('NanoHTTPD 源码与规定的官方版本不一致。')
const cwd=fileURLToPath(new URL('../',import.meta.url)),tmp=await mkdtemp(join(tmpdir(),'sindre-java-https-'))
const disk=join(tmp,'incoming'),cls=join(tmp,'classes')
await Promise.all([mkdir(disk),mkdir(cls)])
const openssl=(...opts)=>execFileSync('openssl',opts,{stdio:'ignore'})
async function make(label){
  const key=join(tmp,label+'.key'),cert=join(tmp,label+'.pem')
  openssl('req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN='+label,
    '-addext','subjectAltName=IP:127.0.0.1','-addext','extendedKeyUsage=serverAuth,clientAuth')
  const pem=await readFile(cert,'utf8');return {label,key:await readFile(key),cert:pem,certificate:pem,fingerprint:new X509Certificate(pem).fingerprint256}
}
let proc,end,off=()=>{},send=()=>{},callbacks=0,opens=0,accept=true
try{
  if(!apple)execFileSync('java',['-XX:ActiveProcessorCount=1','-XX:+UseSerialGC','-Xss512k','-Xmx48m','-m','jdk.compiler/com.sun.tools.javac.Main','-d',cls,resolve(source),
    join(cwd,'templates/expo/modules/sindre-local-https/android/src/main/java/expo/modules/sindrelocal/LocalHttpsServer.java'),join(cwd,'templates/expo/modules/sindre-local-https/android/src/main/java/expo/modules/sindrelocal/LocalHttpsSender.java'),join(cwd,'qa/connect/LocalHttpsFixture.java')],{stdio:'inherit'})
  const [a,b]=await Promise.all([make('source'),make('receiver')])
  if(!apple)openssl('pkcs12','-export','-in',join(tmp,'receiver.pem'),'-inkey',join(tmp,'receiver.key'),'-out',join(tmp,'test.p12'),'-passout','pass:sindre-jvm-fixture')
  const native=apple?await (await import('./connect/apple-https-build.mjs')).buildAppleLocalFixture({tmp,root:cwd,sender:a,receiver:b}):{bin:'java',args:['-XX:ActiveProcessorCount=2','-XX:+UseSerialGC','-Xmx40m','-cp',cls,'LocalHttpsFixture',join(tmp,'test.p12'),join(tmp,'source.pem'),disk]}
  let event=()=>{},started=false,confirmCount=0,seen
  const bridge={available:()=>true,foreground:()=>true,permission:async()=>{throw Error('loopback must not ask')},
    onBackground:()=>()=>{},randomBytes:n=>new Uint8Array(randomBytes(n)),getIdentity:async()=>({fingerprint:b.fingerprint,certificate:b.cert}),
    events:fn=>{event=fn;return()=>{event=()=>{}}},
    async start(address,port,cert,fingerprint){
      assert.equal(address,'127.0.0.1');assert.equal(port,0);assert.equal(cert,a.cert);assert.equal(fingerprint,a.fingerprint.replaceAll(':','').toLowerCase())
      return new Promise((ok,no)=>{
        proc=spawn(native.bin,native.args,{stdio:['pipe','pipe','pipe']})
        end=once(proc,'exit');proc.once('error',no);end.then(()=>{if(!started)no(Error('fixture did not open'))})
        send=(...args)=>{if(proc.stdin.writable)proc.stdin.write(args.map(x=>Buffer.from(String(x)).toString('base64')).join('\t')+'\n')}
        createInterface({input:proc.stdout}).on('line',line=>{
          const [kind,id,x,y,z,v]=line.split('\t').map(x=>Buffer.from(x,'base64').toString())
          if(kind==='ready'){started=true;ok({port:Number(id),fingerprint:b.fingerprint});return}
          if(kind==='request')event({kind,id,method:x,path:y,peer:z,json:v})
          if(kind==='progress'||kind==='stored')event({kind,id,size:Number(x),digest:y,uri:z})
          if(kind==='ended')event({kind,id})
        })
      })
    },
    allowBody:(id,n)=>send('allow',id,n),reply:(id,n,b)=>send('reply',id,n,b),async stop(){if(proc?.exitCode===null){send('stop');await end}},
  }
  configureNativeHttps(bridge)
  assert.equal((await nearby.getLocalDeviceIdentity()).ok,true)
  const life=new AbortController()
  const opts={address:'127.0.0.1',label:b.label,peer:a,signal:life.signal,confirmListen:()=>true,
    confirm:({files})=>{confirmCount++;assert.equal(files.length,1);return accept},
    onStored:async({item,uri,integrity})=>{callbacks++;assert.equal(integrity,'sha256');const h=createHash('sha256')
      for await(const piece of createReadStream(fileURLToPath(uri)))h.update(piece);seen={size:item.size,hash:h.digest('hex')}}}
  const receiver=await nearby.receive(opts);assert.ok(receiver.ok,JSON.stringify(receiver));off=receiver.value.stop
  const sendFile=async(file,approve=true)=>sendLocalHttpsFile({identity:a,peer:{...b,address:'127.0.0.1',port:receiver.value.port},
    signal:new AbortController().signal,file,confirm:()=>approve})
  const total=13_104_273,sample=Buffer.alloc(65536);for(let i=0;i<sample.length;i++)sample[i]=(i*7+3)&255
  function* chunks(){let left=total;while(left>0){const n=Math.min(left,sample.length);yield sample.subarray(0,n);left-=n}}
  const h=createHash('sha256');for(const c of chunks())h.update(c);const digest=h.digest('hex')
  const file={name:'sample.bin',size:total,sha256:digest,open:()=>{opens++;return (async function*(){yield* chunks()})()}}
  assert.equal((await sendFile(file,false)).state,'cancelled');assert.equal(opens,0);assert.equal(confirmCount,0)
  accept=false;assert.equal((await sendFile(file)).state,'declined');assert.equal(opens,0)
  accept=true;assert.deepEqual(await sendFile(file),{state:'received',bytes:total});assert.deepEqual(seen,{size:total,hash:digest})
  const before=await readdir(disk);assert.equal(before.length,1)
  await assert.rejects(sendFile({...file,sha256:'0'.repeat(64)}));
  // 发送端可能先因连接关闭结束；只接受限定时间内确实删除的暂存文件。
  for(let n=0;n<80&&(await readdir(disk)).length!==before.length;n++)await new Promise(r=>setTimeout(r,25))
  assert.deepEqual(await readdir(disk),before);assert.equal(callbacks,1)
  await off();assert.equal(await end.then(x=>x[0]),0)
  console.log((apple?'Apple Network.framework / macOS':'Android 生产 Java / OpenJDK')+' 收件方向已通过：13,104,273 字节、摘要一致、拒收不读源、错摘要清理。')
  await (await import('./connect/native-send-outgoing.mjs')).exerciseOutgoing({native,identity:b,recipient:a,dir:tmp,disk,chunks,size:total,digest})
  console.log((apple?'Apple Network.framework / macOS 回环':'Android 生产 Java 宿主 / OpenJDK 回环')+'：用户双侧确认；13,104,273 字节，私有文件 SHA-256 一致；拒收不读源、错摘要不交付并清理。移动端 Keychain/Keystore、Expo、真机和官方客户端未验。')
}finally{try{await off()}catch{}if(proc?.exitCode===null)proc.kill();await rm(tmp,{recursive:true,force:true})}
