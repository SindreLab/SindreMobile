import {test} from 'node:test'
import assert from 'node:assert/strict'
import {request} from 'node:https'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {createMemberBenefits,createAccount} from 'sindremobile/membership'
import {openDesk} from '../templates/orders/service.mjs'

test('公开 SDK → 真实回环 HTTPS 沙箱：只在确认后记账、重复不发奖、邀请/设备/账号独立，不创建支付或真实账号',async()=>{
  const temp=mkdtempSync(join(tmpdir(),'sm-benefit-')),codeA=randomUUID(),codeB=randomUUID()
  let server
  try {
    const crt=join(temp,'tls.cert'),key=join(temp,'tls.key')
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',crt],{stdio:'ignore'})
    const ca=readFileSync(crt),now0=Date.now();let now=now0
    server=await openDesk({key:readFileSync(key),cert:ca,demoBenefits:true,now:()=>now,accountCodes:new Map([[codeA,'atelier'],[codeB,'visitor']])})
    const api=(token,path,method='GET',json,signal)=>new Promise((resolve,reject)=>{
      const headers={};if(token)headers.authorization='Bearer '+token
      if(json!==undefined)headers['content-type']='application/json'
      const req=request(server.origin+'/api'+path,{method,headers,ca,signal},r=>{
        const chunks=[];r.on('data',x=>chunks.push(x));r.on('end',()=>{
          if(!r.statusCode||r.statusCode>=300)return reject(Error(String(r.statusCode)))
          try{const text=Buffer.concat(chunks).toString();resolve(text?JSON.parse(text):undefined)}catch(e){reject(e)}
        })
      });req.on('error',reject);req.end(json===undefined?undefined:JSON.stringify(json))
    })
    const enter=async c=>(await api('','/session','POST',{code:c})).token
    const routes=t=>({status:s=>api(t,'/member-benefits','GET',undefined,s),prepare:(op,s)=>api(t,'/member-benefits/prepare','POST',op,s),
      apply:(id,s)=>api(t,'/member-benefits/'+id,'POST',{},s),receipt:(id,s)=>api(t,'/member-benefits/'+id,'GET',undefined,s)})
    await assert.rejects(api('','/member-benefits'),/401/)
    const a=await enter(codeA),b=await enter(codeB),ar=routes(a),br=routes(b)
    const a0=await ar.status(),b0=await br.status(),alice=createMemberBenefits(a0.accountId,ar),bob=createMemberBenefits(b0.accountId,br)
    assert.notEqual(a0.accountId,b0.accountId);assert.equal((await alice.getStatus()).points,0)
    assert.equal((await alice.checkIn(i=>{assert.match(i.explanation,/UTC/);return false})).state,'declined')
    assert.equal((await alice.getStatus()).checkIn,'available')
    const r=await alice.checkIn(()=>true);assert.equal(r.state,'applied')
    await ar.apply(r.ticket);await assert.rejects(br.receipt(r.ticket),/404/);await assert.rejects(alice.checkIn(()=>true),/409/)
    assert.equal((await alice.getStatus()).points,1)
    const c=a0.coupons[0];await alice.claimCoupon(c.id,()=>true)
    assert.equal((await alice.getStatus()).coupons[0].state,'claimed')
    assert.equal((await bob.getStatus()).coupons[0].state,'available')
    await bob.acceptInvitation(a0.invitation.displayCode,()=>true)
    assert.equal((await alice.getStatus()).invitation.acceptedCount,1);assert.equal((await alice.getStatus()).points,2)
    await assert.rejects(bob.acceptInvitation(a0.invitation.displayCode,()=>true),/409/)
    const a2=await enter(codeA),a3=await enter(codeA);await assert.rejects(enter(codeA),/409/)
    const own=await api(a2,'/member-center')
    const publicA2=own.sessions.find(s=>s.current).id
    assert.equal((await alice.revokeDeviceSession(publicA2,()=>false)).state,'declined')
    assert.equal((await api(a2,'/member-center')).sessions.length,3)
    await alice.revokeDeviceSession(publicA2,()=>true);await assert.rejects(api(a2,'/member-center'),/401/)
    await enter(codeA);assert.equal((await alice.getStatus()).devices.active,3)
    const me=(await api(a,'/member-center')).sessions.find(s=>s.current).id
    await assert.rejects(alice.revokeDeviceSession(me,()=>true),/409/)
    // 进程内的合成服务使用自己的时钟；刚准备的意向在超时后不能发奖。
    const bx=await br.prepare({action:'check-in',target:null});now+=61000
    await br.apply(bx.ticket);assert.equal((await br.receipt(bx.ticket)).state,'rejected');assert.equal((await bob.getStatus()).points,0)
    assert.equal(server.audit.uploads,0);await api(a3,'/session','DELETE');alice.close();bob.close()
  }finally{await server?.close();rmSync(temp,{recursive:true,force:true})}
})

const instant=()=>new Date().toISOString()
const intent=(accountId,action,target=null)=>({accountId,ticket:'public-ticket',action,target,title:'确认',explanation:'此操作需要本人确认',
  serverTime:instant(),expiresAt:new Date(Date.now()+30000).toISOString()})
test('缺失栏目不是零值；断网只查原回执，拒绝错误目标/账号，换账号后不提交旧操作',async()=>{
  let owner='u1',action,target,answer,state='pending',reads=0,applies=0,signalAtPrepare
  const host={status:async()=>({accountId:owner,serverTime:instant(),points:null,checkIn:null,coupons:null,devices:null,invitation:null}),
    prepare:async(op,s)=>{signalAtPrepare=s;action=op.action;target=op.target;return intent(owner,action,target)},
    apply:async()=>{applies++;throw Error('offline after send')},
    receipt:async(ticket)=>{reads++;return{accountId:owner,ticket,action,target,state}}}
  const it=createMemberBenefits('u1',host)
  assert.equal((await it.getStatus()).coupons,null)
  const r=await it.claimCoupon('shop1',()=>true);assert.equal(r.state,'pending');assert.equal(applies,1);assert.equal(reads,1)
  await assert.rejects(it.claimCoupon('shop1',()=>true),/上次/)
  target='wrong';await assert.rejects(it.getReceipt(r.ticket),/目标/)
  target='shop1';owner='other';await assert.rejects(it.getReceipt(r.ticket),/本账户/)
  owner='u1';state='applied';assert.equal((await it.getReceipt(r.ticket)).state,'applied');assert.equal(it.getPending(),null)
  let started;const barrier=new Promise(resolve=>{started=resolve})
  const t=it.checkIn(()=>{started();return new Promise(resolve=>{answer=resolve})});await barrier
  it.close();assert.equal(signalAtPrepare.aborted,true);answer(true);await assert.rejects(t,/关闭/);assert.equal(applies,1)
  await assert.rejects(it.getStatus(),/关闭/)
})
test('账户删除：取消不写；待审核不等于已删；只有本账户服务端已完成回执才清除本地会话',async()=>{
  let who='first',state='pending',issued=0,owner='first'
  const svc={login:async()=>('synthetic-token-for-'+who),me:async()=>({id:who,displayName:'合成用户'}),revoke:async()=>{},
    deletion:t=>({prepare:async()=>{assert.equal(t,'synthetic-token-for-first');return intent(who,'delete-account')},
      apply:async()=>{issued++},receipt:async ticket=>({accountId:owner,ticket,action:'delete-account',target:null,state})})}
  const acct=createAccount(svc);await acct.login('synthetic')
  assert.equal((await acct.deleteAccount(()=>false)).state,'declined');assert.equal(issued,0)
  assert.equal((await acct.deleteAccount(()=>true)).state,'pending');assert.equal(acct.get().state,'authenticated')
  assert.equal(acct.getPendingDeletion(),'public-ticket');await assert.rejects(acct.deleteAccount(()=>true),/核对/)
  state='applied';owner='wrong';await assert.rejects(acct.getDeletionReceipt('public-ticket'),/本账户/)
  assert.equal(acct.get().state,'authenticated');owner='first'
  assert.equal((await acct.getDeletionReceipt('public-ticket')).state,'applied');assert.equal(acct.get().state,'anonymous')
  assert.equal(acct.getPendingDeletion(),null);assert.equal(issued,1)
})
