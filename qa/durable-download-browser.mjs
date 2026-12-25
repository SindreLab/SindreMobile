// 公共包入口 + 真实 HTTPS + 同磁盘用户资料的两个独立 Chromium 进程。仅用合成数据/临时证书。
import assert from 'node:assert/strict'
import {createServer} from 'node:https'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {once} from 'node:events'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const tmp=await mkdtemp(join(tmpdir(),'sm-reopen-browser-'))
const B=1024*1024,data=Buffer.alloc(B*2+137)
for(let i=0;i<data.length;i++)data[i]=(i*7)%251
const digest=createHash('sha256').update(data).digest('hex')
let server,context,epoch=1;const requests=[]
const options={headless:true,ignoreHTTPSErrors:true,...(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{}),args:['--disable-dev-shm-usage']}
try {
  const bundle=await build({stdin:{contents:"import {download} from 'sindremobile/network/transfer';window.testDownload=download",resolveDir:root},
    bundle:true,platform:'browser',format:'iife',write:false,define:{global:'globalThis',...Object.fromEntries(['ENABLE_INNER_HTML','ENABLE_ADJACENT_HTML','ENABLE_CLONE_NODE','ENABLE_CONTAINS','ENABLE_SIZE_APIS','ENABLE_TEMPLATE_CONTENT','ENABLE_MUTATION_OBSERVER'].map(key=>[key,'false'])),'process.env.TARO_ENV':'"h5"','process.env.NODE_ENV':'"production"','process.env':'{}'}})
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout','key.pem','-out','cert.pem'],{cwd:tmp,stdio:'ignore'})
  let signalSecond;const second=new Promise(resolve=>{signalSecond=resolve})
  server=createServer({key:await readFile(join(tmp,'key.pem')),cert:await readFile(join(tmp,'cert.pem'))},(req,res)=>{
    if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><script src="/consumer.js"></script>');return}
    if(req.url==='/consumer.js'){res.writeHead(200,{'Content-Type':'application/javascript'}).end(bundle.outputFiles[0].contents);return}
    if(req.url!=='/asset.bin'){res.writeHead(404).end();return}
    const m=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range??'')
    if(!m){res.writeHead(400).end();return}
    const start=Number(m[1]),end=Math.min(Number(m[2]),data.length-1)
    requests.push({epoch,start,end,validator:req.headers['if-range']??null})
    if(epoch===1&&start===B){signalSecond();return} // process exits with one in-flight, uncommitted range
    res.writeHead(206,{'content-type':'application/octet-stream','content-length':end-start+1,'content-range':'bytes '+start+'-'+end+'/'+data.length,'etag':'"fixture-41"'}).end(data.subarray(start,end+1))
  })
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const origin='https://127.0.0.1:'+server.address().port
  async function launch(){context=await chromium.launchPersistentContext(join(tmp,'profile'),options);const page=await context.newPage();page.on('pageerror',e=>console.error('Consumer error:',e.message));await page.goto(origin);await page.waitForFunction(()=>typeof window.testDownload?.resumable==='function',undefined,{timeout:8000});return page}
  let page=await launch()
  await page.evaluate(()=>{window.task=window.testDownload.resumable(location.origin+'/asset.bin',{resumeKey:'account1-artifact2'});window.dl=window.task.resume()})
  let timeout
  try{await Promise.race([second,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('No second Range from the public API')),20000)})])}finally{clearTimeout(timeout)}
  // Do not call task.pause() or discard(); terminate the browser, then start a separate process.
  const cdp=await context.newCDPSession(page), crashed=page.waitForEvent('crash',{timeout:10000})
  void cdp.send('Page.crash').catch(()=>{});await crashed
  await context.close();context=undefined;epoch=2;page=await launch()
  const out=await page.evaluate(async()=>{
    const task=window.testDownload.resumable(location.origin+'/asset.bin',{resumeKey:'account1-artifact2'})
    const r=await window.testDownload.resume(task)
    if(!r.ok)throw Error(r.reason)
    const discard=await task.discard();if(!discard.ok)throw Error(discard.reason)
    const bytes=await r.value.file.blob.arrayBuffer()
    return{size:bytes.byteLength,sha256:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')}
  })
  assert.deepEqual(out,{size:data.length,sha256:digest})
  assert.deepEqual(requests.filter(x=>x.epoch===1).map(x=>x.start),[0,B])
  assert.deepEqual(requests.filter(x=>x.epoch===2).map(x=>x.start),[B,B*2])
  assert.ok(requests.filter(x=>x.start>0).every(x=>x.validator==='"fixture-41"'))
  console.log(JSON.stringify({chromium:context.browser()?.version(),publicEntry:'sindremobile/network/transfer',rendererCrashBeforeRelaunch:true,bytes:out.size,sha256:digest,ranges:requests},null,2))
}finally{
  await context?.close();if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
  await rm(tmp,{recursive:true,force:true})
}
