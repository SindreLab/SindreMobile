/** 受控 HTTPS 联调服务：只监听回环，只用内存样件及合成账户。不是生产身份、文件或订单服务。 */
import {createServer} from 'node:https'
import {localGenerator} from './assistant.mjs'
import {once} from 'node:events'
import {createReadStream} from 'node:fs'
import {readFile,realpath,stat} from 'node:fs/promises'
import {randomBytes} from 'node:crypto'
import {extname,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'

const LIMIT=1024*1024, token=()=>randomBytes(32).toString('hex')
const status=n=>Object.assign(Error('request failed'),{status:n})
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon'}
const orderSeeds=[
  {id:'FW-021',title:'折面样件 A',status:'待核对',role:'atelier'},
  {id:'FW-022',title:'折面样件 B',status:'已登记',role:'atelier'},
  {id:'FW-101',title:'参考件 01',status:'只读',role:'visitor'},
]
async function readBody(req,limit) {
  const chunks=[];let n=0
  if(Number(req.headers['content-length'])>limit)throw status(413)
  for await(const chunk of req){n+=chunk.length;if(n>limit)throw status(413);chunks.push(chunk)}
  return Buffer.concat(chunks,n)
}
function live(map,key,now){
  const value=map.get(key)
  if(!value||value.until<=now()){if(value)map.delete(key);return}
  return value
}

/** accountCodes 的键是开发者生成的随机访问码，值为 atelier 或 visitor。无第三方账号、支付或订单写入。 */
export async function openDesk({key,cert,dist,accountCodes,port=0,now=Date.now,generate,mapData,demoBenefits=false,membershipUntil=now()+30*86400000}){
  if(!accountCodes?.size||[...accountCodes].some(([code,role])=>typeof code!=='string'||code.length<20||code.length>128||!['atelier','visitor'].includes(role)))throw Error('请提供随机合成访问码。')
  const assets=dist?await realpath(dist):null,sessions=new Map(),grants=new Map(),files=new Map()
  // 账号有独立主体；同等级只获得相同示例目录，绝不共用工作区、附件或草稿。
  const principals=new Map([...accountCodes].map(([code,role])=>[code,{id:token(),workspace:token(),role}]))
  const rewards=demoBenefits === true ? (await import('./member-benefits.mjs')).createRewardsSandbox({owners:principals.values(),sessions,grants,now}) : null
  const accountRecord=(owner,id)=>owner.id+':'+id
  const records=new Map(), options={inspection:['正常','需复核','暂停使用'],booking:['上午 09:00','上午 11:00','下午 14:00','下午 16:00']}
  const membership=owner=>{
    const held=owner.role==='atelier',active=held&&now()<membershipUntil
    return {serverTime:new Date(now()).toISOString(),tier:held?'协作席位':'访客',state:held?(active?'active':'expired'):'guest',
      until:held?new Date(membershipUntil).toISOString():null,readOrders:true,uploadModel:active}
  }
  const generating=new Set(),mapBusy=new Set()
  const audit={sessions:0,lists:0,memberships:0,uploads:0,models:0}
  const server=createServer({key,cert,requestTimeout:30000,headersTimeout:15000},async(req,res)=>{
    const send=(n,value)=>{res.writeHead(n,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(value===undefined?undefined:JSON.stringify(value))}
    try{
      const path=new URL(req.url,'https://localhost').pathname, method=req.method
      if(!path.startsWith('/api/')){
        if(method!=='GET'||!assets)throw status(404)
        const source=await realpath(resolve(assets,'.'+decodeURIComponent(path==='/'?'/index.html':path))).catch(()=>null)
        if(!source||!source.startsWith(assets+sep)||!(await stat(source)).isFile())throw status(404)
        res.writeHead(200,{'Content-Type':types[extname(source)]??'application/octet-stream','X-Content-Type-Options':'nosniff'});createReadStream(source).on('error',()=>res.destroy()).pipe(res);return
      }
      for(const map of [sessions,grants])for(const [id,obj] of map)if(obj.until<=now())map.delete(id)
      if(path==='/api/session'&&method==='POST'){
        if(req.headers['content-type']?.split(';')[0]!=='application/json')throw status(415)
        let parsed;try{parsed=JSON.parse((await readBody(req,2048)).toString())}catch(e){throw e.status?e:status(400)}
        const owner=principals.get(parsed?.code);if(!owner)throw status(401)
        if(rewards && !rewards.allowLogin(owner))throw status(409)
        if(sessions.size>=100)throw status(429)
        const id=token();sessions.set(id,{owner,publicId:token().slice(0,20),created:now(),until:now()+15*60000});audit.sessions++;return send(200,{token:id})
      }
      const match=/^\/api\/orders\/([A-Za-z0-9_-]+)\/(attachment|ticket|model)$/.exec(path)
      if(match?.[2]==='attachment'&&method==='POST'){
        const type=req.headers['content-type'];if(typeof type!=='string'||!/^multipart\/form-data\s*;/i.test(type))throw status(415)
        const body=await readBody(req,LIMIT+16*1024)
        let data;try{data=await new Response(body,{headers:{'Content-Type':type}}).formData()}catch{throw status(400)}
        const grant=live(grants,data.get('ticket'),now)
        const user=grant&&live(sessions,grant.session,now)
        if(!grant||grant.id!==match[1]||!user||!membership(user.owner).uploadModel)throw status(403)
        const input=data.get('file')
        if(!(input instanceof Blob)||!input.name||!(/\.stl$/i.test(input.name))||!input.size)throw status(422)
        if(input.size>LIMIT)throw status(413)
        grants.delete(data.get('ticket'))
        const bytes=Buffer.from(await input.arrayBuffer())
        if(!live(sessions,grant.session,now)||!membership(user.owner).uploadModel)throw status(403)
        // 文件只当用户自己的未知样件保存；STL 几何解析由已有查看器负责。
        files.set(accountRecord(user.owner,grant.id),bytes);audit.uploads++;return send(201,{bytes:bytes.length})
      }
      const session=req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1], auth=live(sessions,session,now)
      if(!auth)throw status(401)
      if(path==='/api/session'&&method==='DELETE'){
        sessions.delete(session);for(const [k,g] of grants)if(g.session===session)grants.delete(k)
        return send(204)
      }
      if(path==='/api/map'&&method==='POST'){
        if(typeof mapData!=='function')throw status(503)
        if(req.headers['content-type']?.split(';')[0]!=='application/json')throw status(415)
        let query;try{query=JSON.parse((await readBody(req,4096)).toString())}catch(e){throw e.status?e:status(400)}
        if(!live(sessions,session,now))throw status(401)
        if(mapBusy.has(auth.owner))throw status(429)
        const stop=new AbortController(),close=()=>stop.abort(),timer=setTimeout(close,10000)
        mapBusy.add(auth.owner);res.once('close',close)
        try{const result=await mapData(query,stop.signal);if(!live(sessions,session,now))throw status(401);return send(200,result)}
        catch(e){throw e.status?e:status(502)}finally{mapBusy.delete(auth.owner);clearTimeout(timer);res.off('close',close)}
      }
      if(path==='/api/assistant' && method==='POST'){
        if(typeof generate!=='function')throw status(503)
        if(req.headers['content-type']?.split(';')[0]!=='application/json')throw status(415)
        let data;try{data=JSON.parse((await readBody(req,9*1024)).toString())}catch(e){throw e.status?e:status(400)}
        if(typeof data?.prompt!=='string'||!data.prompt.trim()||data.prompt.length>2000)throw status(422)
        if(!live(sessions,session,now))throw status(401)
        if(generating.has(auth.owner))throw status(429)
        const stop=new AbortController(),close=()=>stop.abort(),timer=setTimeout(close,55000)
        res.once('close',close);generating.add(auth.owner)
        try{
          const answer=await generate(data.prompt.trim(),stop.signal)
          if(!live(sessions,session,now))throw status(401)
          if(typeof answer!=='string'||!answer.trim()||answer.length>12000)throw status(502)
          return send(200,{answer})
        }catch(e){throw e.status?e:status(502)}finally{generating.delete(auth.owner);clearTimeout(timer);res.off('close',close)}
      }
      if(path.startsWith('/api/member-benefits')){
        if(!rewards)throw status(404)
        if(path==='/api/member-benefits'&&method==='GET')return send(200,rewards.status(auth.owner))
        if(path==='/api/member-benefits/prepare'&&method==='POST'){
          if(req.headers['content-type']?.split(';')[0]!=='application/json')throw status(415)
          let op;try{op=JSON.parse((await readBody(req,1024)).toString())}catch(e){throw e.status?e:status(400)}
          if(!live(sessions,session,now))throw status(401)
          return send(200,rewards.make(auth.owner,op,session))
        }
        const cmd=/^\/api\/member-benefits\/([A-Za-z0-9-]{36})$/.exec(path)
        if(cmd&&method==='POST'){rewards.apply(auth.owner,cmd[1],session);return send(204)}
        if(cmd&&method==='GET')return send(200,rewards.receipt(auth.owner,cmd[1]))
        throw status(404)
      }
      if(path==='/api/membership'&&method==='GET'){audit.memberships++;return send(200,membership(auth.owner))}
      // 仅查询自己的计量和可显示会话 ID；公开 ID 与 bearer/上游密钥无关。示例没有商户、账单或积分提供方。
      if(path==='/api/member-center' && method==='GET'){
        const owned=orderSeeds.filter(o=>o.role===auth.owner.role)
        return send(200,{serverTime:new Date(now()).toISOString(),plans:null,points:rewards?rewards.status(auth.owner).points:null,orders:null,
          usage:[{id:'order.models',title:'已交付模型',used:owned.filter(o=>files.has(accountRecord(auth.owner,o.id))).length,limit:owned.length,unit:'份'}],
          sessions:[...sessions.entries()].filter(([,v])=>v.owner===auth.owner).map(([t,v])=>({
            id:v.publicId,title:t===session?'当前访问':'其他访问',current:t===session,
            createdAt:new Date(v.created).toISOString(),expiresAt:new Date(v.until).toISOString()
          }))})
      }
      if(path==='/api/field'&&method==='GET')return send(200,{workspace:auth.owner.workspace})
      const field=/^\/api\/field\/(inspection|booking)$/.exec(path)
      if(field){
        const entry=accountRecord(auth.owner,field[1]), current=()=>records.get(entry)??{revision:0,value:''}
        if(method==='GET')return send(200,current())
        if(method!=='PUT')throw status(405)
        if(req.headers['content-type']?.split(';')[0]!=='application/json')throw status(415)
        let data;try {data=JSON.parse((await readBody(req,2048)).toString())}catch(e){throw e.status?e:status(400)}
        if(!live(sessions,session,now))throw status(401)
        if(!data||!Number.isSafeInteger(data.revision)||data.revision<0||!options[field[1]].includes(data.value))throw status(422)
        const prev=current()
        if(prev.revision!==data.revision)throw status(409)
        // 中间没有 await，条件核对与更新在该单进程演示中不可分割。
        const next={revision:prev.revision+1,value:data.value};records.set(entry,next);return send(200,next)
      }
      if(path==='/api/orders'&&method==='GET'){
        audit.lists++;return send(200,{profile:{member:auth.owner.role==='atelier'?'协作工作室':'访客工作室',canUpload:membership(auth.owner).uploadModel},
          orders:orderSeeds.filter(o=>o.role===auth.owner.role).map(({role,...o})=>({...o,model:files.has(accountRecord(auth.owner,o.id))}))})
      }
      const order=match&&orderSeeds.find(o=>o.id===match[1]&&o.role===auth.owner.role);if(!order)throw status(404)
      if(match[2]==='ticket'&&method==='POST'){
        if(!membership(auth.owner).uploadModel)throw status(403)
        if(grants.size>=100)throw status(429)
        const ticket=token();grants.set(ticket,{id:order.id,session,until:now()+60000});return send(201,{ticket})
      }
      if(match[2]==='model'&&method==='GET'){
        const bytes=files.get(accountRecord(auth.owner,order.id));if(!bytes)throw status(404);audit.models++;return send(200,{bytes:bytes.length,base64:bytes.toString('base64')})
      }
      throw status(404)
    }catch(e){if(!res.headersSent&&!res.destroyed)send(e.status??500,{message:'请求未完成'})}
  })
  server.listen(port,'127.0.0.1');await once(server,'listening')
  return {origin:'https://127.0.0.1:'+server.address().port,audit,close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()})}
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
  const [dist,certPath,keyPath,codePath]=process.argv.slice(2)
  if(!codePath)throw Error('node service.mjs <dist/h5> <cert.pem> <key.pem> <访问码文件>')
  const code=(await readFile(codePath,'utf8')).trim()
  const generate=process.env.SINDRE_LOCAL_MODEL?localGenerator(process.env.SINDRE_LOCAL_MODEL):undefined
  const mapData=process.env.SINDRE_AMAP_KEY?(await import('sindremobile/map/server')).createAmapDataServer({key:process.env.SINDRE_AMAP_KEY}):undefined
  const s=await openDesk({dist,generate,mapData,demoBenefits:process.env.SINDRE_DEMO_BENEFITS==='1',cert:await readFile(certPath),key:await readFile(keyPath),accountCodes:new Map([[code,'atelier']])})
  console.log('本机联调服务：'+s.origin+'；访问码在你指定的文件中。仅合成数据。')
}
