import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,renameSync,appendFileSync,statSync,existsSync,accessSync,unlinkSync,rmSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Buffer} from 'node:buffer'
import {wxDurable} from '../src/network/transfer/durable-weapp.ts'
import {nativeJournal} from '../src/network/transfer/durable.native.ts'
import {blockBytes as B,createDurableDownload,fetchRanges} from '../src/network/transfer/durable.ts'
import {grantedFile} from '../src/storage/file/expo-files.ts'
import {createSync} from '../src/sync/index.ts'

const target='https://model.example/file.stl?token=private-test-value'
const data=Buffer.alloc(B+37);for(let i=0;i<data.length;i++)data[i]=i%241
function files(t) {const p=mkdtempSync(join(tmpdir(),'sm-durable-'));t.after(()=>rmSync(p,{recursive:true,force:true}));return p}
function wxHost(root,reply={}) {
  let n=0;const calls=[]
  const fs={
    accessSync:p=>accessSync(p),statSync:p=>statSync(p),mkdirSync:(p,r)=>mkdirSync(p,{recursive:r}),
    readFileSync:(p,enc)=>enc?readFileSync(p,enc):Uint8Array.from(readFileSync(p)).buffer,
    writeFileSync:(p,b)=>writeFileSync(p,typeof b==='string'?b:Buffer.from(b)),
    appendFileSync:(p,b)=>appendFileSync(p,Buffer.from(b)),renameSync,unlinkSync,rmdirSync:(p)=>rmSync(p,{recursive:true})
  }
  const host={env:{USER_DATA_PATH:root},getFileSystemManager:()=>fs,
    downloadFile({header}){
      calls.push(header);const [,first,last]=header.Range.match(/^bytes=(\d+)-(\d+)$/)
      const content=reply.data??data,start=+first,end=Math.min(+last,content.length-1)
      let heads,aborted=false
      const promise=Promise.resolve().then(()=>{
        const temp=join(root,'wx-temp-'+(++n))
        const body=content.subarray(start,end+1)
        heads?.({header:{ETag:reply.etag??'"v1"','Content-Length':String(body.length),'Content-Range':content.length?
          'bytes '+(reply.wrong?start+1:start)+'-'+end+'/'+content.length:'bytes */0'}})
        if(aborted)throw Error('aborted')
        writeFileSync(temp,body)
        return{statusCode:reply.status??(content.length?206:416),tempFilePath:temp}
      })
      return Object.assign(promise,{onHeadersReceived(fn){heads=fn},offHeadersReceived(){},abort(){aborted=true}})
    }}
  return {calls,host}
}
const pauseOne=task=>task.resume({onProgress(){task.pause()}})
test('WeChat filesystem contract: reopen with a new handle, do not redownload committed bytes, keep delivered path after discard',async t=>{
  const root=files(t),one=wxHost(root),a=wxDurable(target,{resumeKey:'user7-order42'},one.host)
  assert.equal((await pauseOne(a)).reason,'cancelled');assert.equal(a.getStatus().received,B)
  const journal=join(root,'sindremobile-download-v1',readdirSync(join(root,'sindremobile-download-v1'))[0])
  assert.equal(readFileSync(join(journal,'header.json'),'utf8').includes('private-test-value'),false)
  // Interrupted unpublished bytes must not count after relaunch.
  writeFileSync(join(journal,'part-1.writing'),Buffer.alloc(7,0xff))
  const two=wxHost(root),b=wxDurable(target,{resumeKey:'user7-order42'},two.host)
  const r=await b.resume();assert.equal(r.ok,true);assert.deepEqual(readFileSync(r.value.file.path),data)
  assert.deepEqual(two.calls,[{Range:'bytes='+B+'-'+(data.length-1),'If-Range':'"v1"'}])
  assert.equal((await b.discard()).ok,true);assert.ok(!existsSync(journal));assert.ok(existsSync(r.value.file.path))
})
test('switching address, entity or reply range never splices; same-size locally corrupted block is not delivered',async t=>{
  const root=files(t),id={resumeKey:'slot'},first=wxHost(root);await pauseOne(wxDurable(target,id,first.host))
  const changedAddress=wxHost(root),other=wxDurable(target+'/other',id,changedAddress.host)
  assert.equal((await other.resume()).reason,'unavailable');assert.equal((await other.discard()).reason,'unavailable');assert.equal(changedAddress.calls.length,0)
  for(const settings of [{etag:'"different"'},{etag:'W/"v1"'},{status:200},{wrong:true}]){
    const next=wxHost(root,settings);assert.equal((await wxDurable(target,id,next.host).resume()).reason,'unavailable')
  }
  const dir=join(root,'sindremobile-download-v1',readdirSync(join(root,'sindremobile-download-v1'))[0])
  let bytes=readFileSync(join(dir,'part-0'));bytes[2]^=0xff;writeFileSync(join(dir,'part-0'),bytes)
  const task=wxDurable(target,id,wxHost(root).host)
  assert.equal((await task.resume()).reason,'execution_failed')
  assert.equal(readdirSync(root).filter(n=>n.startsWith('sindre-ready-')).length,0)
  assert.equal((await task.discard()).ok,true)
})
test('zero-byte representation, disabled host, invalid URI, quota, duplicate concurrent task and cancellation',async t=>{
  const root=files(t),o={resumeKey:'r'}
  const empty=await wxDurable(target,o,wxHost(root,{data:Buffer.alloc(0)}).host).resume()
  assert.equal(empty.ok,true);assert.equal(statSync(empty.value.file.path).size,0)
  assert.equal((await wxDurable(target,o,{}).resume()).reason,'unsupported')
  assert.equal((await wxDurable('http://example.com',o,wxHost(root).host).resume()).reason,'unavailable')
  assert.equal((await wxDurable(target,{resumeKey:'size',maxBytes:16},wxHost(root).host).resume()).reason,'unavailable')
  let second
  const t1=wxDurable(target,{resumeKey:'collision'},wxHost(root).host)
  const t2=wxDurable(target,{resumeKey:'collision'},wxHost(root).host)
  await t1.resume({onProgress(){second??=t2.resume();t1.pause()}})
  assert.equal((await second).reason,'unavailable')
  const aborted=new AbortController();aborted.abort()
  assert.equal((await t2.resume({signal:aborted.signal})).reason,'cancelled')
})
test('Expo contract: disk journal survives adapter recreation; fresh native file grant reads exact bytes',async t=>{
  const root=files(t);let counter=0
  class Directory{
    constructor(parent,...segments){this.path=join(parent.path??parent,...segments)}get exists(){return existsSync(this.path)}
    create(){mkdirSync(this.path,{recursive:true})}delete(){rmSync(this.path,{recursive:true})}
  }
  class File{
    constructor(dir,n){this.file=join(dir.path??dir,n)}
    get uri(){return 'file://'+this.file}get exists(){return existsSync(this.file)}get size(){return statSync(this.file).size}
    create(){writeFileSync(this.file,'',{flag:'wx'})}write(x){writeFileSync(this.file,x)}bytes(){return readFileSync(this.file)}text(){return readFileSync(this.file,'utf8')}
    move(target){renameSync(this.file,target.file);this.file=target.file}delete(){unlinkSync(this.file)}
    open(mode){const path=this.file;return {writeBytes:async b=>appendFileSync(path,b),readBytes:async n=>readFileSync(path).subarray(0,n),close(){}}}
  }
  const doc=join(root,'docs'),cache=join(root,'cache');mkdirSync(doc);mkdirSync(cache)
  const fs={Directory,File,Paths:{document:doc,cache}},options={resumeKey:'app-acc'}
  const h=()=>({platform:'RN',withStore:(id,fn)=>fn(nativeJournal(fs,id)),fetchRange:fetchRanges(async(_url,opts)=>{
    const [,a,b]=opts.headers.Range.match(/(\d+)-(\d+)/),from=+a,to=Math.min(+b,data.length-1);counter++
    return new Response(data.subarray(from,to+1),{status:206,headers:{etag:'"v"','content-range':'bytes '+from+'-'+to+'/'+data.length}})
  })})
  assert.equal((await pauseOne(createDurableDownload(target,options,h()))).reason,'cancelled')
  const task=createDurableDownload(target,options,h()),r=await task.resume()
  assert.equal(r.ok,true);assert.equal(counter,2)
  const grant=grantedFile(r.value.file);assert.ok(grant);assert.deepEqual(Buffer.from(await grant.file.open('r').readBytes(data.length)),data)
  await task.discard();assert.ok(existsSync(grant.file.file))
})
test('sync: persisted idempotency key survives failure after remote acknowledgement; local cursor commits once after reopening',async t=>{
  const root=files(t),local=join(root,'outbox.json'),remote=join(root,'server.json')
  writeFileSync(local,JSON.stringify({cursor:null,changes:[{id:'unique-42',value:7}]}));writeFileSync(remote,'[]')
  const get=p=>JSON.parse(readFileSync(p,'utf8')),set=(p,x)=>{writeFileSync(p+'.next',JSON.stringify(x));renameSync(p+'.next',p)}
  const sent=[];let interrupted=true
  const port=()=>({allowsSync:()=>true,local:{async pending(){return get(local)},async commit(batch,r){
    if(interrupted){interrupted=false;throw Error('terminate before commit')}
    if(get(local).cursor!==batch.cursor)return false
    set(local,{cursor:r.cursor,changes:batch.changes.filter(op=>!r.acknowledged.includes(op.id))});return true}},
    remote:{async exchange(b){sent.push(b.changes.map(c=>c.id));const seen=new Set(get(remote));for(const c of b.changes)seen.add(c.id);set(remote,[...seen])
      return{cursor:'c42',acknowledged:b.changes.map(c=>c.id),changes:[],conflicts:[]}}}})
  assert.equal((await createSync(port()).start()).reason,'execution_failed');assert.equal(get(local).cursor,null)
  assert.equal((await createSync(port()).start()).ok,true);assert.deepEqual(sent,[['unique-42'],['unique-42']]);assert.deepEqual(get(remote),['unique-42'])
  assert.deepEqual(get(local),{cursor:'c42',changes:[]})
})
