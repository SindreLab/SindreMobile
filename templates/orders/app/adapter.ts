import {createMapData} from 'sindremobile/map/data'
import {createMemberBenefits,createMemberCenter,createMembership,type BenefitsService,type BenefitView,type MembershipStatus} from 'sindremobile/membership'
import { http } from 'sindremobile/network'
import type { MobileFile } from 'sindremobile/storage/file'
import { businessOrigin } from './endpoint'

/** 可替换的业务契约。服务端决定账号、权益、订单归属；页面不缓存访问令牌。 */
export type Order = { id:string; title:string; status:string; model:boolean }
export type Profile = { member:string; canUpload:boolean }
export type Membership={tier:string;state:'active'|'expired'|'guest';until:string|null;readOrders:boolean;uploadModel:boolean}
export const FILE_LIMIT = 1024 * 1024
export type Desk = ReturnType<typeof createDesk>

export function createDesk(origin:string) {
  const url = new URL(origin)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw Error('请配置可信 HTTPS 业务服务的源地址。')
  }
  let token = '', generation = 0
  const same=(started:number)=>{if(started!==generation)throw Error('当前账号已切换，本次结果已丢弃。')}
  const route = (id:string) => {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw Error('订单编号无效。')
    return '/orders/' + id
  }
  // 业务接口永远绑定请求发起时的会话；旧成功或旧失败均不能污染已切换的界面。
  async function wire<T>(key:string,path:string,method:'GET'|'POST'|'PUT'|'DELETE',json?:unknown,signal?:AbortSignal,timeout=12000) {
    const res=await http.request<T>(url.origin+'/api'+path,{method,json,headers:key?{Authorization:'Bearer '+key}:{},signal,timeout})
    return res.data
  }
  async function call<T>(path:string, method:'GET'|'POST'|'PUT'|'DELETE'='GET', json?:unknown,signal?:AbortSignal,timeout=12000) {
    if(!token)throw Error('请先登录工作区。')
    const started=generation,key=token
    try{const data=await wire<T>(key,path,method,json,signal,timeout);same(started);return data}
    catch(e){same(started);throw e}
  }
  /** 每次查询都读取本会话的服务端权益；不要把 UI 状态或本机时钟当服务端授权。 */
  async function readMembership() {
    const data=await call<Membership&{serverTime:string}>('/membership')
    if(!data||typeof data.uploadModel!=='boolean'||typeof data.readOrders!=='boolean')throw Error('会员权益数据无效。')
    const status:MembershipStatus={tier:data.tier,state:data.state,serverTime:data.serverTime,validUntil:data.until,
      features:data.uploadModel?['model.upload']:[]}
    return {data,status}
  }
  const rights=createMembership({status:async()=>(await readMembership()).status})
  const center=createMemberCenter(signal=>call<unknown>('/member-center','GET',undefined,signal))
  let rewards:ReturnType<typeof createMemberBenefits>|null=null
  async function openBenefits(){
    if(rewards)return rewards
    const rev=generation
    async function payload<T>(path:string,method:'GET'|'POST'='GET',body?:unknown,signal?:AbortSignal):Promise<T>{
      const data=await call<T>(path,method,body,signal)
      if(data===undefined||data===null)throw Error('活动服务没有返回数据。')
      return data
    }
    const first=await payload<BenefitView>('/member-benefits');same(rev)
    const path=(ticket:string)=>'/member-benefits/'+encodeURIComponent(ticket)
    let initial:BenefitView|undefined=first
    const host:BenefitsService={
      async status(signal){if(initial){const v=initial;initial=undefined;return v}return payload<BenefitView>('/member-benefits','GET',undefined,signal)},
      prepare:(op,signal)=>payload('/member-benefits/prepare','POST',op,signal),
      apply:(ticket,signal)=>call(path(ticket),'POST',{},signal),
      receipt:(ticket,signal)=>payload(path(ticket),'GET',undefined,signal),
    }
    return rewards??=createMemberBenefits(first.accountId,host)
  }
  function clear(){
    rewards?.close();rewards=null;token='';const next=++generation
    rights.invalidate();center.invalidate();return next
  }
  const revoke=(key:string)=>wire<unknown>(key,'/session','DELETE')
  return {
    rights,center,openBenefits,
    mapData:createMapData((query,signal)=>call<unknown>('/map','POST',query,signal)),
    async login(code:string) {
      const previous=token,started=clear()
      if(previous)try{await revoke(previous)}catch{/* 本地已退出旧账号；服务器会话仍须有独立过期策略。 */}
      same(started)
      const session=await wire<{token:string}>('','/session','POST',{code})
      const issued=session?.token
      if(typeof issued!=='string'||issued.length<16||issued.length>4096||/[\u0000-\u0020\u007f]/.test(issued))throw Error('登录响应无效。')
      if(started!==generation){
        // 已发出的旧登录可能在退出之后才签发令牌，只撤销旧任务自己取得的凭据。
        if(issued!==token)try{await revoke(issued)}catch{}
        same(started)
      }
      token=issued
      rights.invalidate();center.invalidate()
    },
    async logout() {
      const previous=token;clear()
      if(previous)await revoke(previous)
    },
    async fieldWorkspace() {
      const data=await call<{workspace:string}>('/field')
      if(!data || typeof data.workspace!=='string' || !/^[a-zA-Z0-9_-]{16,96}$/.test(data.workspace)) throw Error('工作区标识无效。')
      return data.workspace
    },
    field(kind:'inspection'|'booking') {
      if(kind!=='inspection'&&kind!=='booking')throw Error('未知的现场记录类型。')
      const endpoint='/field/'+kind
      const snapshot=(data: {revision:number;value:string}|undefined) => {
        if(!data||!Number.isSafeInteger(data.revision)||data.revision<0||typeof data.value!=='string')throw Error('服务端没有返回有效记录。')
        return data
      }
      const read=async()=>snapshot(await call<{revision:number;value:string}>(endpoint))
      return {read, async write(value:string,revision:number) {
        try{return {status:'saved' as const,snapshot:snapshot(await call<{revision:number;value:string}>(endpoint,'PUT',{value,revision}))}}
        catch(e){if(e && typeof e==='object' && 'status' in e && e.status===409)return {status:'conflict' as const,snapshot:await read()};throw e}
      }}
    },
    async ask(prompt:string,signal?:AbortSignal){
      if(typeof prompt!=='string'||!prompt.trim()||prompt.length>2000)throw Error('请输入 1 到 2000 字的文字。')
      const response=await call<{answer:string}>('/assistant','POST',{prompt:prompt.trim()},signal,60000)
      if(typeof response?.answer!=='string'||!response.answer.trim()||response.answer.length>12000)throw Error('服务没有返回可用文本。')
      return response.answer
    },
    async membership(){
      const {data,status}=await readMembership()
      // 复用同一次已鉴权响应，会员中心、SDK 和服务端对到期拥有同一语义。
      const verified=await createMembership({status:async()=>status}).getStatus()
      return {tier:verified.tier,state:verified.state,until:verified.validUntil,readOrders:data.readOrders,
        uploadModel:verified.features.includes('model.upload')} satisfies Membership
    },
    async list() {
      const value=await call<{profile:Profile; orders:Order[]}>('/orders')
      if(!value || !value.profile || typeof value.profile.member!=='string' || typeof value.profile.canUpload!=='boolean'
        || !Array.isArray(value.orders) || !value.orders.every(o=>o && typeof o.id==='string' && /^[A-Za-z0-9_-]{1,64}$/.test(o.id)
        && typeof o.title==='string' && typeof o.status==='string' && typeof o.model==='boolean')) throw Error('订单数据格式不正确。')
      return value
    },
    async upload(id:string,file:MobileFile,onProgress:(percent:number)=>void) {
      if(!/\.stl$/i.test(file.name) || (file.size!==undefined && (file.size<1 || file.size>FILE_LIMIT))) throw Error('请选择 1 MiB 以内的 STL 样件。')
      const started=generation,path=route(id), grant=await call<{ticket:string}>(path+'/ticket','POST',{})
      if(!grant || typeof grant.ticket!=='string' || !grant.ticket || grant.ticket.length>512) throw Error('服务端未签发上传凭证。')
      await http.upload(url.origin+'/api'+path+'/attachment',{file,form:{ticket:grant.ticket},timeout:30000,
        onProgress:p=>{if(started===generation&&p.percent!==undefined)onProgress(Math.floor(p.percent))}}).catch(e=>{same(started);throw e})
      same(started)
    },
    async model(id:string):Promise<ArrayBuffer> {
      const value=await call<{bytes:number; base64:string}>(route(id)+'/model')
      if(!value || !Number.isInteger(value.bytes) || value.bytes<1 || value.bytes>FILE_LIMIT || typeof value.base64!=='string'
        || value.base64.length!==4*Math.ceil(value.bytes/3)) throw Error('服务端模型数据无效。')
      if(typeof atob!=='function')throw Error('当前平台未接入模型解码。')
      const raw=atob(value.base64)
      if(raw.length!==value.bytes)throw Error('服务端模型长度不匹配。')
      const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i)
      return bytes.buffer
    },
  }
}

export function configuredDesk():Desk {
  const origin=businessOrigin || (typeof location!=='undefined' ? location.origin : '')
  if(!origin || !origin.startsWith('https://')) throw Error('请先配置 HTTPS 业务服务。未发送任何凭证。')
  return createDesk(origin)
}
