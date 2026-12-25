import {useEffect,useRef,useState} from 'react'
import {Action,Entry,Group} from 'sindremobile/ui'
import type {MemberOverview} from 'sindremobile/membership'
import {configuredDesk,type Desk} from './workspace/adapter'
import {Password} from './workspace/parts'
import {LiveMemberBenefits} from './LiveMemberBenefits'

/** 样例卡继续离线可用。只有明确打开并登录后，才请求用户自己的账户服务。 */
export function LiveMemberCenter() {
  const client=useRef<Desk|null>(null),active=useRef(true),generation=useRef(0),reading=useRef(false)
  const [open,setOpen]=useState(false),[code,setCode]=useState(''),[connected,setConnected]=useState(false)
  const [value,setValue]=useState<MemberOverview|null>(null),[busy,setBusy]=useState(false),[note,setNote]=useState('')
  useEffect(()=>{active.current=true;return ()=>{
    active.current=false;generation.current++;const api=client.current;client.current=null
    if(api)void api.logout().catch(()=>{/* 本地界面已移除，服务器保留自己的短期过期策略。 */})
  }},[])
  async function leave() {
    generation.current++;const api=client.current;client.current=null;reading.current=false
    setConnected(false);setValue(null);setCode('');setBusy(false);setNote('已清除本页账户信息。')
    const rev=generation.current
    if(api)try{await api.logout()}catch{if(active.current&&generation.current===rev)setNote('本页已退出，暂未确认服务端是否撤销。')}
  }
  async function read(first:boolean) {
    if(reading.current) return
    const rev=generation.current
    reading.current=true;setBusy(true);setNote('');setValue(null)
    let api=client.current
    const current=()=>active.current&&rev===generation.current
    try{
      if(first) {api=configuredDesk();await api.login(code);if(!current()){await api.logout().catch(()=>{});return}client.current=api;setConnected(true);setCode('')}
      if(!api)throw Error()
      const overview=await api.center.getOverview()
      if(current())setValue(overview)
    }catch(e){
      if(current()){if(e && typeof e==='object' && 'status' in e && e.status===401){await leave();if(active.current)setNote('会话无效，请重新登录。')}
        else setNote('账户服务未能读回资料。请核对网络、地址或访问码；不会展示本地样例代替。')}
    }finally{if(current()){reading.current=false;setBusy(false)}}
  }
  if(!open)return <Group title="我的账户" variant="list"><Action secondary onPress={()=>setOpen(true)}>连接账户中心</Action></Group>
  return <Group title="我的账户" variant="list">
    {!connected?<><Password value={code} onChange={setCode}/><Action busy={busy||!code.trim()} onPress={()=>void read(true)}>登录并查看账户</Action></>:
      <><Action secondary busy={busy} onPress={()=>void read(false)}>刷新账户资料</Action><Action secondary onPress={()=>void leave()}>退出账户中心</Action></>}
    {value&&<>
      {value.usage===null?<Entry title="用量未接入"/>:value.usage.length?value.usage.map(x=><Entry key={x.id} title={x.title} note={x.used+' / '+(x.limit===null?'未设上限':x.limit)+' '+x.unit}/>):<Entry title="暂无用量项目"/>}
      {value.sessions===null?<Entry title="会话列表未接入"/>:value.sessions.length?value.sessions.map(x=><Entry key={x.id} title={x.title} note={(x.current?'本次会话':'其他会话')+' · 有效至 '+x.expiresAt.slice(11,16)+' UTC'}/>):<Entry title="没有活跃会话"/>}
      <Entry title={value.points===null?'积分未接入':'积分余额：'+value.points}/>
      {value.plans===null?<Entry title="付费方案未接入"/>:value.plans.length?value.plans.map(p=><Entry key={p.id} title={p.title} note={p.amountMinor+' 最小货币单位（'+p.currency+'） · '+p.period+' · '+(p.autoRenew?'自动续费':'不自动续费')+' · '+p.cancelGuide}/>):<Entry title="暂无可选方案"/>}
      {value.orders===null?<Entry title="账单未接入"/>:value.orders.length?value.orders.map(o=><Entry key={o.reference} title={o.reference} note={o.state+' · '+o.amountMinor+' 最小货币单位（'+o.currency+'）'}/>):<Entry title="暂无交易账单"/>}
      {client.current&&<LiveMemberBenefits api={client.current} sessions={value.sessions} onOverview={setValue}/>}
    </>}
    {note&&<Entry tone="info" title={note}/>}
  </Group>
}
