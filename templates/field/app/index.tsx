import { useEffect, useRef, useState } from 'react'
import { Action, Entry, Group, Screen } from 'sindremobile/ui'
import { createDraft, type DraftState, type DraftSnapshot } from 'sindremobile/storage/draft'
import { configuredDesk, type Desk } from './adapter'
import { Frame, Password } from './parts'
import { initialView } from './start'

type Kind = 'inspection' | 'booking'
type View = Kind | 'dashboard'
const kinds: Kind[] = ['inspection', 'booking']
const config = {
  inspection: {title:'现场记录', label:'核对结果', options:['正常','需复核','暂停使用']},
  booking: {title:'预约意向', label:'偏好时段', options:['上午 09:00','上午 11:00','下午 14:00','下午 16:00']},
}
type Sheet = ReturnType<typeof createDraft<string>>
type EntryMap<T> = Record<Kind, T>
type Account = {api: Desk; sheets: EntryMap<Sheet>}
const empty = (): EntryMap<DraftState<string> | null> => ({inspection:null, booking:null})
const label = (s: DraftState<string> | null) => !s ? '尚未读取' : s.dirty ? '本机草稿 · 尚未同步' : s.revision ? '服务端已确认' : '尚未填写'
function makeSheets(workspace: string): EntryMap<Sheet> {
  const make = (kind: Kind) => createDraft<string>('sample.'+workspace+'.'+kind, '',
    (v): v is string => v === '' || (typeof v==='string' && config[kind].options.includes(v)))
  return { inspection: make('inspection'), booking: make('booking') }
}

/** 现场表单、预约意向和看板三个可编辑入口。真实身份仅在当前页面生效；断网可继续保存非敏感选项。 */
export default function FieldDesk() {
  const [view, setView] = useState<View>(initialView), [code, setCode] = useState('')
  const [account, setAccount] = useState<Account|null>(null), [rows, setRows] = useState(empty)
  const [conflict, setConflict] = useState<DraftSnapshot<string>|null>(null)
  const [working,setWorking] = useState(false), [note,setNote] = useState(''), [failed,setFailed] = useState(false)
  const busy = useRef(false), alive = useRef(true)
  useEffect(()=>{alive.current=true; return ()=>{alive.current=false}},[])
  const brief = (text:string, error=false) => { if(alive.current){setNote(text);setFailed(error)} }
  const reset = () => {setAccount(null);setRows(empty());setConflict(null);setCode('')}
  async function run(fn:()=>Promise<void>) {
    if(busy.current)return;busy.current=true;setWorking(true);brief('')
    try { await fn() } catch(e) {
      if(!alive.current)return
      if(e && typeof e === 'object' && 'status' in e && e.status===401){reset();brief('会话已过期。请重新登录以读取本账号的草稿。',true)}
      else brief(e instanceof Error ? e.message : '操作未完成，草稿没有丢弃。',true)
    } finally {busy.current=false;if(alive.current)setWorking(false)}
  }
  function select(next:View) {setView(next);setConflict(null);brief('')}
  async function signIn() {
    const api=configuredDesk();await api.login(code)
    try {
      const sheets=makeSheets(await api.fieldWorkspace())
      const [inspection,booking]=await Promise.all(kinds.map(k=>sheets[k].read()))
      if(!alive.current){await api.logout();return}
      setRows({inspection,booking});setAccount({api,sheets});setCode('')
    } catch(e) {try {await api.logout()} catch {} throw e}
  }
  type Method = 'refresh'|'sync'|'useRemote'
  async function act(kind:Kind, method:Method) {
    if(!account)return
    const sheet=account.sheets[kind],gateway=account.api.field(kind)
    if(method==='useRemote'){
      const data=await sheet.useRemote(gateway);if(!alive.current)return
      setRows(prev=>({...prev,[kind]:data}));setConflict(null);brief('已采用服务端当前版本。');return
    }
    const r=await sheet[method](gateway);if(!alive.current)return
    setRows(prev=>({...prev,[kind]:r.draft}));setConflict(r.status==='conflict'?r.remote:null)
    brief(r.status==='conflict'?'其他设备已更新：你的草稿仍然保留。':r.status==='pending'?'服务端没有新版本，本机仍有草稿。':'已核对服务端版本。',r.status==='conflict')
  }
  const row = view==='dashboard'?null:rows[view]
  return <Frame><Screen brand="FIELD DESK　／　SindreMobile" title={view==='dashboard'?'现场看板':config[view].title}
    caption="现场核对与时段意向。先记在本机，再决定是否同步。">
    {!account?<Group title="登录样例工作区"><Password value={code} onChange={setCode}/>
      <Action busy={working||!code.trim()} onPress={()=>void run(signIn)}>打开工作区</Action></Group>:<>
      {view==='dashboard'?<Group title="最近工作" variant="list">
        {kinds.map(k=><Group key={k} title={config[k].title} variant="list"
          action={<Action secondary busy={working} onPress={()=>select(k)}>打开{config[k].title}</Action>}>
          <Entry title={rows[k]?.value||'暂无记录'} note={label(rows[k])}/></Group>)}
      </Group>:<>
        <Group title={config[view].label} action={<Action secondary busy={working} onPress={()=>select('dashboard')}>返回看板</Action>}>
          <Entry title={row?.value||'尚未选择'} note={label(row)}/>
          {config[view].options.map(option=><Action key={option} secondary busy={working || row?.value===option}
            onPress={()=>void run(async()=>{const data=await account.sheets[view].save(option);if(!alive.current)return
              setRows(prev=>({...prev,[view]:data}));brief('已保存到本机，尚未上传。')})}>{option}</Action>)}
        </Group>
        <Group title="同步" variant="list">
          <Entry title={view==='booking'?'此处只登记时段意向，不等于确认预约。':'只保存核对结果，不填写姓名、联系方式或其他隐私信息。'}/>
          <Action secondary busy={working} onPress={()=>void run(()=>act(view,'refresh'))}>检查服务端版本</Action>
          {row?.dirty && !conflict && <Action busy={working} onPress={()=>void run(()=>act(view,'sync'))}>确认同步草稿</Action>}
          {conflict&&<><Entry title={'服务端：'+(conflict.value||'尚未填写')} note={'版本 '+conflict.revision}/>
            <Action secondary busy={working} onPress={()=>{setConflict(null);brief('继续保留本机草稿。')}}>保留我的草稿</Action>
            <Action busy={working} onPress={()=>void run(()=>act(view,'useRemote'))}>舍弃本机草稿，采用服务端</Action></>}
        </Group>
      </>}
      <Group title="账户" variant="list"><Action secondary busy={working} onPress={()=>void run(async()=>{
        try{await account.api.logout()}finally{reset()}brief('已退出。重新登录同一测试账户可继续编辑。')})}>退出工作区</Action></Group>
    </>}
    {note&&<Entry tone={failed?'error':'info'} title={note}/>}
  </Screen></Frame>
}
