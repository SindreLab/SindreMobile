import {useState} from 'react'
import {Action,Entry,Group,ManualInput,Screen} from 'sindremobile/ui'
import {displayLength} from './length'
import {clipboard} from 'sindremobile/system/actions'
export default function MeasureTools(){
  const [text,setText]=useState('25.4'),[reverse,setReverse]=useState(false),[note,setNote]=useState('')
  const result=displayLength(text,reverse?'in':'mm'),ok=result!==''
  return <Screen title="长度换算" caption="精确换算关系：1 英寸等于 25.4 毫米；结果最多保留六位小数。">
    <Group title="输入"><ManualInput value={text} onChange={v=>{setText(v);setNote('')}} label={reverse?'长度（英寸）':'长度（毫米）'}/>
      <Action secondary onPress={()=>{setReverse(x=>!x);setNote('')}}>切换换算方向</Action></Group>
    <Group title="换算结果"><Entry title={result||'请输入有效的十进制数'} note="仅在本机计算。"/>
      <Action busy={!ok} onPress={()=>void clipboard.copy(result).then(r=>setNote(r.ok?'已复制结果。':r.message))}>复制结果</Action></Group>
    {note&&<Entry tone="info" title={note}/>}
  </Screen>
}
