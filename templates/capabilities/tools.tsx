import {useEffect,useMemo,useState,useSyncExternalStore} from 'react'
import {Action,Entry,Group,ManualInput,Screen} from 'sindremobile/ui'
import {clipboard} from 'sindremobile/system/actions'
import {createRouter,RouteHost,AppErrorBoundary,logger} from 'sindremobile/app'
import {createI18n} from 'sindremobile/i18n'
import {createState} from 'sindremobile/state'
import {useStore} from 'sindremobile/state/react'
import {displayLength} from './length'
function Workspace(){
 const [text,setText]=useState('25.4'),[reverse,setReverse]=useState(false),[note,setNote]=useState('')
 const r=useMemo(()=>createRouter({home:'/measure',history:'/measure/history'},'home'),[])
 const lang=useMemo(()=>createI18n({zh:{title:'长度换算',history:'本次计算记录'},en:{title:'Length conversion',history:'This session'}},'zh-CN','zh'),[])
 const store=useMemo(()=>createState<readonly string[]>([]),[]),history=useStore(store)
 useSyncExternalStore(lang.subscribe,lang.getVersion,lang.getVersion)
 useEffect(()=>{logger.info('app.ready');return()=>{store.set([])}},[store])
 const result=displayLength(text,reverse?'in':'mm'),ok=result!==''
 return <RouteHost router={r} screens={{
  home:()=> <Screen title={lang.t('title')} caption="1 英寸等于 25.4 毫米；结果最多保留六位小数。">
    <Group title="输入"><ManualInput value={text} onChange={v=>{setText(v);setNote('')}} label={reverse?'长度（英寸）':'长度（毫米）'}/>
      <Action secondary onPress={()=>{setReverse(x=>!x);setNote('')}}>切换换算方向</Action></Group>
    <Group title="换算结果"><Entry title={result||'请输入有效的十进制数'} note="仅在本机计算。"/>
      <Action busy={!ok} onPress={()=>void clipboard.copy(result).then(v=>setNote(v.ok?'已复制结果。':v.message))}>复制结果</Action>
      <Action secondary busy={!ok} onPress={()=>{const sample=text.trim()+(reverse?' in':' mm')+' → '+result;store.set(old=>[...old.slice(-15),sample]);setNote('已加入本次计算记录。')}}>记入本次记录</Action></Group>
    <Group title="工作台"><Action secondary onPress={()=>{void r.push('history')}}>查看计算记录</Action>
      <Action secondary onPress={()=>lang.setLanguage(lang.getLanguage()==='en'?'zh-CN':'en')}>中文 / EN</Action></Group>
    {note&&<Entry tone="info" title={note}/>}
  </Screen>,
  history:()=> <Screen title={lang.t('history')} caption="只保留在本次工作台，离开后清空。"><Group title="最近 16 项" variant="list">
   {history.length?history.map((row,i)=><Entry key={i} title={row}/>):<Entry title="本次没有记录"/>}</Group><Action onPress={()=>{void r.back()}}>返回换算</Action></Screen>
 }}/>
}
export default function MeasureTools(){return <AppErrorBoundary fallback={retry=><Screen title="工具未能显示"><Action onPress={retry}>重试工作台</Action></Screen>}><Workspace/></AppErrorBoundary>}
