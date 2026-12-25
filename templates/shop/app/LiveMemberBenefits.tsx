import {useEffect,useRef,useState} from 'react'
import {Action,Entry,ManualInput} from 'sindremobile/ui'
import type {BenefitView,DeviceSession,MemberIntent,MemberOverview} from 'sindremobile/membership'
import type {Desk} from './workspace/adapter'

type Rewards=Awaited<ReturnType<Desk['openBenefits']>>
type Ask=(x:MemberIntent)=>Promise<boolean>
type Reply={state:string;ticket?:string}
/** 常规账户页面不自动加载活动。用户点开后再读；确认卡展示自家后台的影响说明，不将本地点击显示为已签到。 */
export function LiveMemberBenefits({api,sessions,onOverview}:{api:Desk;sessions:readonly DeviceSession[]|null;onOverview:(v:MemberOverview)=>void}){
  const [updatedSessions,setSessions]=useState<readonly DeviceSession[]|null>(null)
  const [v,setView]=useState<BenefitView|null>(null),[message,notice]=useState(''),[invite,setInvite]=useState('')
  const [busy,setBusy]=useState(false),[intent,explain]=useState<MemberIntent|null>(null),[pending,setPending]=useState('')
  const yes=useRef<((answer:boolean)=>void)|null>(null),active=useRef(true),locked=useRef(false),host=useRef<Rewards|null>(null)
  useEffect(()=>{active.current=true;return()=>{active.current=false;yes.current?.(false);yes.current=null}},[])
  async function run(fn:(r:Rewards,ask:Ask)=>Promise<Reply|undefined>){
    if(locked.current)return
    locked.current=true;setBusy(true);notice('')
    try{
      const r=host.current??await api.openBenefits()
      if(!active.current)return
      host.current=r
      const result=await fn(r,data=>new Promise<boolean>(resolve=>{
        if(!active.current){resolve(false);return}yes.current=resolve;explain(data)
      }))
      if(!active.current)return
      if(result)notice(result.state==='applied'?'服务端已确认。':result.state==='declined'?'已取消，未提交。':result.state==='pending'?'已提交，结果待核对。':'服务端未接受此操作。')
      setPending(r.getPending()?.ticket??'')
      const next=await r.getStatus();if(active.current)setView(next)
      if(result?.state==='applied'){const current=await api.center.getOverview();if(active.current){setSessions(current.sessions);onOverview(current)}}
    }catch{if(active.current)notice('未能读取或核对本账户活动。请确认服务已开通，稍后可重新读取。')}
    finally{if(active.current){setBusy(false);explain(null)}yes.current=null;locked.current=false}
  }
  function answer(ok:boolean){const done=yes.current;yes.current=null;explain(null);done?.(ok)}
  if(!v)return <><Action secondary busy={busy} onPress={()=>void run(async()=>undefined)}>查看会员活动</Action>{message&&<Entry title={message} tone="info"/>}</>
  return <>
    <Entry title="会员活动" note="签到、领券和设备操作均以本账户回执为准。"/>
    {v.checkIn!==null&&(v.checkIn==='checked-in'?<Entry title="今日已签到"/>:<Action secondary busy={busy||!!pending} onPress={()=>void run((r,ask)=>r.checkIn(ask))}>今日签到</Action>)}
    {v.coupons?.map(c=>c.state==='available'?<Action key={c.id} secondary busy={busy||!!pending} onPress={()=>void run((r,ask)=>r.claimCoupon(c.id,ask))}>{'领取：'+c.title}</Action>:<Entry key={c.id} title={c.title} note={({claimed:'已领取',used:'已使用',expired:'已过期',available:'可领取'})[c.state]}/>)}
    {v.invitation&&<><Entry title="我的邀请码" note={v.invitation.displayCode+' · 已接受 '+v.invitation.acceptedCount+' 人'}/>
      <ManualInput label="对方的邀请码" value={invite} onChange={setInvite}/>
      <Action secondary busy={busy||!!pending||!invite.trim()} onPress={()=>void run((r,ask)=>r.acceptInvitation(invite.trim(),ask))}>登记邀请码</Action></>}
    {v.devices&&<><Entry title="已登录设备" note={v.devices.active+' 台 · '+(v.devices.limit===null?'未设上限':'上限 '+v.devices.limit+' 台')}/>
      {(updatedSessions??sessions)?.filter(s=>!s.current).map(s=><Action key={s.id} secondary busy={busy||!!pending} onPress={()=>void run((r,ask)=>r.revokeDeviceSession(s.id,ask))}>{'退出：'+s.title+' · '+s.id.slice(-4)}</Action>)}</>}
    {intent&&<><Entry title={intent.title} note={intent.explanation}/><Action onPress={()=>answer(true)}>确认此操作</Action><Action secondary onPress={()=>answer(false)}>不执行</Action></>}
    {pending&&<Action secondary busy={busy} onPress={()=>void run(r=>r.getReceipt(pending))}>核对上次回执</Action>}
    <Action secondary busy={busy} onPress={()=>void run(async()=>undefined)}>刷新活动</Action>
    {message&&<Entry title={message} tone="info"/>}
  </>
}
