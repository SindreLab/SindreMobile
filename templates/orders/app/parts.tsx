import type {PropsWithChildren} from 'react'
import {Input,Text,View} from '@tarojs/components'
import './style.css'
export function Frame({children}:PropsWithChildren){return <View className="od-frame">{children}</View>}
export function Password({value,onChange}:{value:string;onChange:(v:string)=>void}) {
  return process.env.TARO_ENV==='h5'?<label className="od-code"><span>工作室访问码</span>
    <input className="od-password" aria-label="工作室访问码" type="password" autoComplete="off" maxLength={128} value={value} onChange={e=>onChange(e.currentTarget.value)}/></label>:
    <View className="od-code"><Text>工作室访问码</Text><Input className="od-password" password ariaLabel="工作室访问码" maxlength={128} value={value} onInput={e=>onChange(e.detail.value)}/></View>
}
export function RecordHeader({active,count}:{active:boolean;count:number}){return <View className="od-register">
  <View className="od-register-inner"><Text className="od-kicker">FIELDWORK　/　交付档案</Text>
    <Text className="od-feature">{active?'项目登记册':'样件档案室'}</Text>
    <Text className="od-meta">{active?count+' 份订单 · 当前账户':'受邀工作室专用'}</Text></View>
  <View className="od-sheet" aria-hidden="true"><Text>FORM</Text><Text>01</Text></View>
</View>}
