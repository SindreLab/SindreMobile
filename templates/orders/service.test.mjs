import test from 'node:test'
import assert from 'node:assert/strict'
import {request} from 'node:https'
import {randomBytes} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openDesk} from './service.mjs'

test('真实回环 HTTPS：工作室与访客、订单归属、显式交付、读取服务端副本、过期及撤销',async()=>{
  const temp=mkdtempSync(join(tmpdir(),'mobile-orders-'))
  try {
    const key=join(temp,'key.pem'),cert=join(temp,'cert.pem')
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'})
    const ca=readFileSync(cert),writer=randomBytes(22).toString('hex'),guest=randomBytes(22).toString('hex'),peer=randomBytes(22).toString('hex')
    let now=Date.now()
    const s=await openDesk({key:readFileSync(key),cert:ca,accountCodes:new Map([[writer,'atelier'],[guest,'visitor'],[peer,'atelier']]),now:()=>now,membershipUntil:now+5000})
    try {
      const call=(method,path,{session,json,body,type}={})=>new Promise((done,fail)=>{
        const header={};if(session)header.Authorization='Bearer '+session
        if(json!==undefined){type='application/json';body=Buffer.from(JSON.stringify(json))}
        if(type)header['Content-Type']=type
        const r=request(s.origin+'/api'+path,{method,ca,headers:header},res=>{const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>{try{const raw=Buffer.concat(chunks).toString();done({status:res.statusCode,value:raw?JSON.parse(raw):undefined})}catch(e){fail(e)}})})
        r.on('error',fail);r.end(body)
      })
      const enter=async(code)=>(await call('POST','/session',{json:{code}})).value.token
      const upload=async(ticket,bytes)=>{const form=new FormData();form.set('ticket',ticket);form.set('file',new Blob([bytes]),'piece.stl')
        const rep=new Response(form);return call('POST','/orders/FW-021/attachment',{type:rep.headers.get('content-type'),body:Buffer.from(await rep.arrayBuffer())})}
      let alice,bob,ticket;const bytes=Buffer.from('solid part\nendsolid part\n')
      // 独立会话和服务端订单列表
      {
        assert.equal((await call('GET','/orders')).status,401)
        alice=await enter(writer);bob=await enter(guest);assert.notEqual(alice,bob)
        const a=await call('GET','/orders',{session:alice}),b=await call('GET','/orders',{session:bob})
        assert.equal(a.value.profile.canUpload,true);assert.deepEqual(a.value.orders.map(o=>o.id),['FW-021','FW-022']);assert.equal(b.value.profile.canUpload,false)
        assert.equal((await call('POST','/assistant',{session:alice,json:{prompt:'测试'}})).status,503)
        assert.equal((await call('POST','/map',{session:alice,json:{task:'geocode',address:'示例'}})).status,503)
        const member=await call('GET','/membership',{session:alice}),visitor=await call('GET','/membership',{session:bob})
        assert.equal(member.value.state,'active');assert.equal(member.value.uploadModel,true);assert.equal(visitor.value.state,'guest')
        assert.equal((await call('POST','/orders/FW-101/ticket',{session:bob,json:{}})).status,403)
        assert.equal((await call('GET','/orders/FW-021/model',{session:bob})).status,404)
      }
      // 同一授权工作区的表单跨会话可见；另一账户不能读其内容。错误 revision 不覆盖。
      {
        assert.equal((await call('GET','/field')).status,401)
        assert.notEqual((await call('GET','/field',{session:alice})).value.workspace,(await call('GET','/field',{session:bob})).value.workspace)
        assert.equal((await call('GET','/field/inspection',{session:alice})).value.revision,0)
        const put=(value,revision,session=alice)=>call('PUT','/field/inspection',{session,json:{value,revision}})
        assert.equal((await put('正常',0)).value.revision,1)
        assert.equal((await put('暂停使用',0)).status,409)
        assert.equal((await put('其他',1)).status,422)
        assert.deepEqual((await call('GET','/field/inspection',{session:alice})).value,{revision:1,value:'正常'})
        assert.deepEqual((await call('GET','/field/inspection',{session:bob})).value,{revision:0,value:''})
        assert.equal((await call('PUT','/field/booking',{session:alice,json:{revision:0,value:'下午 14:00'}})).value.revision,1)
      }
      // 上传后独立读取字节；每次提交需单独的票据
      {
        ticket=(await call('POST','/orders/FW-021/ticket',{session:alice,json:{}})).value.ticket
        assert.equal(s.audit.uploads,0);assert.equal((await upload(ticket,bytes)).status,201)
        assert.equal((await upload(ticket,bytes)).status,403)
        const r=await call('GET','/orders/FW-021/model',{session:alice});assert.equal(r.status,200)
        assert.deepEqual(Buffer.from(r.value.base64,'base64'),bytes)
        assert.equal((await call('GET','/orders',{session:alice})).value.orders[0].model,true)
      }
      // 同等级的两个账户拥有分开的订单附件、现场记录及本机草稿区；本人重登仍是同一个工作区。
      {
        const other=await enter(peer),again=await enter(writer)
        const workspace=async session=>(await call('GET','/field',{session})).value.workspace
        assert.notEqual(await workspace(other),await workspace(alice));assert.equal(await workspace(again),await workspace(alice))
        const theirOrders=(await call('GET','/orders',{session:other})).value
        assert.equal(theirOrders.profile.canUpload,true);assert.deepEqual(theirOrders.orders.map(o=>o.model),[false,false])
        assert.deepEqual((await call('GET','/field/inspection',{session:other})).value,{revision:0,value:''})
        await call('PUT','/field/inspection',{session:other,json:{value:'需复核',revision:0}})
        assert.deepEqual((await call('GET','/field/inspection',{session:again})).value,{revision:1,value:'正常'})
        assert.equal((await call('GET','/orders',{session:again})).value.orders[0].model,true)
        const portal=async session=>(await call('GET','/member-center',{session})).value
        assert.equal((await call('GET','/member-center')).status,401)
        const primary=await portal(alice),second=await portal(other)
        assert.equal(primary.usage[0].used,1);assert.equal(second.usage[0].used,0)
        assert.equal(primary.sessions.length,2);assert.equal(second.sessions.length,1)
        assert.equal(primary.sessions.filter(v=>v.current).length,1)
        assert.equal(primary.sessions.some(v=>v.id===alice||v.id===again),false)
        assert.equal(primary.sessions.some(v=>v.id===second.sessions[0].id),false)
        assert.equal(primary.orders,null);assert.equal(primary.plans,null);assert.equal(primary.points,null)
      }
      // 退出撤销未用票据，过期会话要求重新登录
      {
        ticket=(await call('POST','/orders/FW-021/ticket',{session:alice,json:{}})).value.ticket
        assert.equal((await call('DELETE','/session',{session:alice})).status,204)
        assert.equal((await upload(ticket,bytes)).status,403)
        assert.equal((await call('GET','/orders',{session:alice})).status,401)
        alice=await enter(writer);ticket=(await call('POST','/orders/FW-021/ticket',{session:alice,json:{}})).value.ticket
        now+=6000;assert.equal((await call('GET','/membership',{session:alice})).value.state,'expired')
        assert.equal((await call('GET','/orders',{session:alice})).value.profile.canUpload,false)
        assert.equal((await call('POST','/orders/FW-021/ticket',{session:alice,json:{}})).status,403)
        assert.equal((await upload(ticket,bytes)).status,403)
        now+=16*60000;assert.equal((await call('GET','/orders',{session:bob})).status,401)
        assert.equal(s.audit.uploads,1);assert.equal(s.audit.models,1)
      }
    }finally{await s.close()}
  } finally{rmSync(temp,{recursive:true,force:true})}
})

test('本机模型适配的请求与响应契约（不加载/不声称验过真实权重）',async()=>{
 const {localGenerator}=await import('./assistant.mjs')
 assert.throws(()=>localGenerator('x:cloud'))
 let request
 const fixture=localGenerator('local-test',async(target,init)=>{request={target,init};return Response.json({done:true,response:'contract sample'})})
 assert.equal(await fixture('synthetic prompt',new AbortController().signal),'contract sample')
 assert.equal(request.target,'http://127.0.0.1:11434/api/generate');assert.equal(request.init.redirect,'error')
 const body=JSON.parse(request.init.body);assert.equal(body.prompt,'synthetic prompt');assert.equal(body.stream,false);assert.ok(!Object.hasOwn(body,'messages'))
 const incomplete=localGenerator('local-test',async()=>Response.json({done:false,response:'incomplete'}))
 await assert.rejects(incomplete('synthetic prompt'))
})
