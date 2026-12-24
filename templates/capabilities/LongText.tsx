import {Text,Textarea,View} from '@tarojs/components'
/** 信令、长文本使用可选中内容，不写剪贴板或日志。 */
export function LongText({label,value,edit}:{label:string;value:string;edit?:(v:string)=>void}){
  if(process.env.TARO_ENV==='h5')return <label style={{display:'block',width:'100%'}}><span>{label}</span><textarea aria-label={label} value={value} readOnly={!edit} spellCheck={false} maxLength={32768} onChange={e=>edit?.(e.currentTarget.value)}
    style={{display:'block',boxSizing:'border-box',width:'100%',minHeight:68,padding:10,border:'1px solid #879b96',borderRadius:6,font:'inherit',background:'transparent',color:'inherit'}}/></label>
  return <View><Text>{label}</Text>{edit?<Textarea value={value} maxlength={32768} ariaLabel={label} onInput={e=>edit(e.detail.value)}/>:<Text selectable>{value}</Text>}</View>
}
