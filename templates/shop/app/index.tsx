import { useCallback, useEffect, useRef, useState } from 'react'
import { Action, Entry, Group, Screen } from 'sindremobile/ui'
import { storage } from 'sindremobile/storage'
import { Cover, MemberCard, Query, Row, Shell, Step, Tabs } from './parts'
import { count, draftKey, findItem, MAX_QTY, memberSamples, money, pack, search, setQuantity, total, unpack, type Line } from './model'
import { startAtMember } from './start'
import { LiveMemberCenter } from './LiveMemberCenter'

type Note = { title: string; tone: 'error' | 'info' }
const groups = ['全部','笔记本','卡片'] as const

/** 商城与会员是可拆分的应用场景；共享 UI、存储，不把商品、权益或价格放进 SDK 核心。 */
export default function PaperShop() {
  const [tab, setTab] = useState(startAtMember ? 2 : 0)
  const [itemId, setItemId] = useState('')
  const [amount, setAmount] = useState(1)
  const [filtering, setFiltering] = useState(false)
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState(0)
  const [sample, setSample] = useState(0)
  const [terms, setTerms] = useState(false)
  const [lines, setLines] = useState<Line[]>([])
  const [baseline, setBaseline] = useState<Line[]>([])
  const [disk, setDisk] = useState<'reading'|'ready'|'unavailable'>('reading')
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<Note | undefined>()
  const writing = useRef(false)
  const alive = useRef(false)
  const readVersion = useRef(0)
  const load = useCallback(async () => {
    const turn = ++readVersion.current
    setDisk('reading')
    try {
      const result = await storage.get(draftKey)
      if (!result.ok) throw new Error(result.message)
      const restored = unpack(result.value)
      if (alive.current && turn === readVersion.current) {
        setLines(restored); setBaseline(restored); setDisk('ready')
      }
    } catch {
      if (alive.current && turn === readVersion.current) setDisk('unavailable')
    }
  }, [])
  useEffect(() => {
    alive.current = true
    void load()
    return () => { alive.current = false; readVersion.current++ }
  }, [load])
  const item = findItem(itemId)
  const member = sample ? memberSamples.member : memberSamples.guest
  const visible = search(query, groups[group])
  const n = count(lines)
  const dirty = JSON.stringify(lines) !== JSON.stringify(baseline)
  const available = item ? MAX_QTY - (lines.find(l => l.id === item.id)?.qty ?? 0) : 0
  const navigate = (index:number) => { setTab(index); setItemId(''); setTerms(false); setNote(undefined) }
  const open = (id:string) => { setItemId(id); setAmount(1); setNote(undefined) }
  function change(id:string, qty:number) {
    if (disk === 'reading' || writing.current) return
    setLines(current => setQuantity(current, id, qty))
    setNote(undefined)
  }
  function add() {
    if (!item || disk === 'reading' || writing.current || amount > available) return
    // React 批处理下即便连击，仍基于最新清单并遵守数量上限。
    setLines(current => setQuantity(current,item.id,Math.min(MAX_QTY,(current.find(l => l.id === item.id)?.qty ?? 0) + amount)))
    setItemId(''); setTab(1); setNote(undefined)
  }
  async function save() {
    if (writing.current || disk !== 'ready' || !dirty) return
    writing.current = true; setSaving(true); setNote(undefined)
    try {
      const result = await storage.set(draftKey, pack(lines))
      if (!result.ok) throw new Error(result.message)
      if (alive.current) {
        setBaseline(lines)
        setNote({ title:'草稿已保存在本机。未下单、未扣款。', tone:'info' })
      }
    } catch {
      if (alive.current) setNote({ title:'无法保存草稿。清单仍在本页，可以重试。', tone:'error' })
    } finally {
      writing.current = false
      if (alive.current) setSaving(false)
    }
  }
  return <Shell><Screen title={item?.name ?? ['山野制纸','我的清单','纸友手记'][tab]}
    caption={item ? item.spec : ['FIELD PRESS　/　纸品选物','FIELD PRESS　/　草稿清单','FIELD PRESS　/　会员预览'][tab]}
    brand="本地样例 · 商品与档案均为合成数据">
    <Tabs items={['选物', '清单' + (n ? ' · ' + n : ''), '会员']} index={tab} onChange={navigate}/>
    {tab === 0 && !item && <>
      <Cover label="本期纸样：灰杉、赤陶与雾蓝色笔记文具"/>
      <Group title={'本期选物　' + visible.length} variant="list"
        action={<Action secondary onPress={() => { if (filtering) { setQuery(''); setGroup(0) }; setFiltering(!filtering) }}>{filtering ? '收起筛选' : '搜索 / 筛选'}</Action>}>
        {filtering && <><Query value={query} onChange={setQuery}/><Tabs items={groups} index={group} onChange={setGroup}/></>}
        {visible.map(p => <Row key={p.id} item={p} onOpen={() => open(p.id)}/>)}
        {!visible.length && <><Entry title="没有匹配的纸品" note="换个关键词，或清除筛选。"/><Action secondary onPress={() => { setQuery(''); setGroup(0) }}>清除筛选</Action></>}
      </Group>
    </>}
    {tab === 0 && item && <>
      <Cover id={item.id} label={item.name + '样品插画'}/>
      <Group title="纸样说明" variant="list"><Entry title={money(item.cents)} note={item.desc}/></Group>
      <Group title="选择数量" action={<Action secondary onPress={() => setItemId('')}>返回选物</Action>}>
        {available > 0 && <Step name={item.name} qty={amount} max={available} onChange={setAmount}/>}
        {available ? <Action busy={disk === 'reading' || saving} onPress={add}>加入清单</Action>
          : <Action secondary onPress={() => navigate(1)}>查看已选的 9 件</Action>}
      </Group>
    </>}
    {tab === 1 && <>
      <Group title={n ? n + ' 件已选' : '草稿清单'} variant="list"
        action={<Action secondary onPress={() => navigate(0)}>继续选物</Action>}>
        {disk === 'reading' && <Entry title="正在读取本机草稿…" tone="loading"/>}
        {disk !== 'reading' && !n && <Entry title="清单还是空的" note="从选物页打开纸品，选好数量后加入清单。"/>}
        {lines.map(line => {
          const p = findItem(line.id)!
          return <Group key={line.id} title={p.name} action={<Action secondary busy={saving} onPress={() => change(p.id,0)}>移除{p.name}</Action>}>
            <Step qty={line.qty} max={MAX_QTY} name={p.name} onChange={q => change(p.id,q)}/>
            <Entry title={'小计 ' + money(p.cents * line.qty)} tone="info"/>
          </Group>
        })}
      </Group>
      {(n > 0 || dirty || note) && <Group title={'合计　' + money(total(lines))} variant="list">
        <Entry title="本地草稿" note="样品金额仅供预览。此模板不创建真实订单，也不接入支付。"/>
        {dirty && disk === 'ready' && <Action onPress={() => void save()} busy={saving}>{saving ? '正在保存…' : '保存本机草稿'}</Action>}
        {note && <Entry {...note}/>}
      </Group>}
      {disk === 'unavailable' && <Group title="本机草稿不可用" variant="list">
        <Entry title="仍可临时选物；本次改动不会覆盖旧草稿，退出后不会保留。" tone="info"/>
        {!dirty && <Action secondary onPress={() => void load()}>重试读取</Action>}
      </Group>}
    </>}
    {tab === 2 && <>
      <MemberCard name={member.name} code={member.code}/>
      <LiveMemberCenter/>
      <Group title="身份预览" variant="list"><Tabs items={['访客示例','会员示例']} index={sample} onChange={i => { setSample(i); setTerms(false) }}/>
        <Entry title={member.title} note={member.note}/></Group>
      <Group title="可见权益" variant="list" action={<Action secondary onPress={() => setTerms(!terms)}>{terms ? '收起说明' : '权益说明'}</Action>}>
        {member.benefits.map((text,i) => <Entry key={text} title={text} note={'0' + (i+1) + '　/　PAPER CLUB'}/>)}
        {terms && <Entry title="展示不等于授权" tone="info"/>}
        {terms && <Entry title="本地样例无真实会员账号、订阅或支付。实际权益必须由业务服务端校验。" tone="info"/>}
      </Group>
    </>}
  </Screen></Shell>
}
