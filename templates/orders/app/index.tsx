import {useRef,useState} from 'react'
import {Action,Entry,Group,Screen} from 'sindremobile/ui'
import {file,type MobileFile} from 'sindremobile/storage/file'
import {ThreeViewer} from 'sindremobile/graphics'
import {configuredDesk,type Desk,type Membership,type Order,type Profile} from './adapter'
import {Frame,Password,RecordHeader} from './parts'

const message=(e:unknown) => e instanceof Error ? e.message : '操作未完成，请重试。'

/** 登录、列表、上传、再次读取预览可以独立替换，不创建订单、不扣款。 */
export default function OrderDesk() {
  const client=useRef<Desk|null>(null), lock=useRef(false)
  const [code,setCode]=useState(''),[profile,setProfile]=useState<Profile|null>(null)
  const [orders,setOrders]=useState<Order[]>([]),[selected,select]=useState(''),[pending,setPending]=useState<MobileFile|null>(null)
  const [model,setModel]=useState<ArrayBuffer|null>(null),[busy,setBusy]=useState(false),[note,setNote]=useState(''),[error,setError]=useState(false)
  const [member,setMember]=useState<Membership|null>(null)
  const current=orders.find(o=>o.id===selected)
  const notify=(v:string,err=false)=>{setNote(v);setError(err)}
  function leave() {client.current=null;setCode('');setProfile(null);setMember(null);setOrders([]);select('');setPending(null);setModel(null)}
  async function list(api:Desk) {
    const data=await api.list();setProfile(data.profile);setOrders(data.orders)
    if(!data.orders.some(o=>o.id===selected)){select('');setPending(null);setModel(null)}
  }
  async function run(action:()=>Promise<void>){
    if(lock.current)return;lock.current=true;setBusy(true);notify('')
    try{await action()}catch(e){
      const status=e && typeof e==='object' && 'status' in e ? e.status : 0
      if(status===401){leave();notify('访问码无效或会话已过期，请重新登录。',true)}
      else if(status===403)notify('当前账户没有此项权限。',true)
      else notify(message(e),true)
    }finally{lock.current=false;setBusy(false)}
  }
  async function login(){const api=configuredDesk();await api.login(code);client.current=api;setCode('')
    try{await list(api)}catch(e){try{await api.logout()}catch{}leave();throw e}}
  const pick=async()=>{const result=await file.pick();if(!result.ok){notify(result.message,result.reason!=='cancelled');return}
    setPending(result.value);notify('已选择文件，尚未上传。')}
  const preview=async()=>{if(current && client.current){const bytes=await client.current.model(current.id);setModel(bytes);notify('已从服务端读取模型。')}}
  const upload=async()=>{if(!current || !pending || !client.current)return
    await client.current.upload(current.id,pending,n=>notify('上传中 '+n+'%'));setPending(null);setModel(null)
    try{await list(client.current)}catch(e){notify('附件已上传，但订单列表刷新失败。请返回清单刷新，不必再次上传。',true);return}
    notify('附件已上传。可从服务端重新读取并查看。')}
  return <Frame><Screen title="样件交付台" caption="工作室的订单、交付文件与模型预览。" brand="STUDIO FILES　／　SindreMobile">
    <RecordHeader active={!!profile} count={orders.length}/>
    {!profile?<Group title="工作室登录"><Password value={code} onChange={setCode}/>
      <Action busy={busy||!code.trim()} onPress={()=>void run(login)}>登录工作台</Action></Group>:<>
      <Group title={profile.member} variant="list" action={<Action secondary busy={busy} onPress={()=>void run(async()=>{
        try{await client.current?.logout()}finally{leave()}notify('已退出工作台。')})}>退出</Action>}>
        {!member&&<Action secondary busy={busy} onPress={()=>void run(async()=>{
          const value=await client.current!.membership();setMember(value);setProfile({...profile,canUpload:value.uploadModel});select('');setPending(null);setModel(null)
        })}>查看会员权益</Action>}
      </Group>
      {member?<Group title="会员中心" variant="list" action={<Action secondary busy={busy} onPress={()=>{setMember(null);notify('')}}>返回订单</Action>}>
        <Entry title={member.tier} note={member.state==='active'?'有效':member.state==='expired'?'已过期':'访客'}/>
        <Entry title={member.uploadModel?'可交付模型':'不可交付模型'} note={member.readOrders?'可查看自己的订单':'无订单读取权限'}/>
        <Entry title={member.until?'有效期至 '+member.until.slice(0,10)+'（UTC）':'无到期日'} note="以服务端授权为准，不会发起付费。"/>
      </Group>:!current?<Group title="交付清单" variant="list" action={<Action secondary busy={busy} onPress={()=>void run(()=>list(client.current!))}>刷新</Action>}>
        {!orders.length&&<Entry tone="info" title="暂无分配给你的订单。"/>}
        {orders.map(o=><Group key={o.id} title={o.title} variant="list" action={<Action secondary busy={busy} onPress={()=>{select(o.id);setModel(null);setPending(null);notify('')}}>打开 {o.id}</Action>}>
          <Entry title={o.status} note={o.id+'　／　'+(o.model?'有附件':'待交付')}/></Group>)}
      </Group>:<>
        <Group title={current.title} variant="list" action={<Action secondary busy={busy} onPress={()=>{select('');setPending(null);setModel(null);notify('')}}>返回清单</Action>}>
          <Entry title={current.status} note={current.id}/>
        </Group>
        <Group title="交付文件"><Entry title={pending?.name??(current.model?'服务端已有模型':'尚无交付文件')} note="STL · 单文件最大 1 MiB"/>
          {profile.canUpload&&<Action secondary busy={busy} onPress={()=>void run(pick)}>选择 STL</Action>}
          {pending&&profile.canUpload&&<Action busy={busy} onPress={()=>void run(upload)}>确认上传</Action>}
          {current.model&&<Action busy={busy} onPress={()=>void run(preview)}>查看服务端模型</Action>}
        </Group>
        {model&&<ThreeViewer src={model} label="订单样件" height={215} maxBytes={1024*1024}/>}
      </>}
    </>}
    {note&&<Entry tone={error?'error':'info'} title={note}/>}
  </Screen></Frame>
}
