import type {PropsWithChildren} from 'react'
import {View,Text,TextInput,useColorScheme} from 'react-native'
export function Frame({children}:PropsWithChildren){return <View style={{flex:1}}>{children}</View>}
export function RecordHeader({active,count}:{active:boolean;count:number}){return <View style={{backgroundColor:'#1a403c',padding:18,marginTop:18,borderRadius:8}}>
  <Text style={{color:'#b3d7cb'}}>FIELDWORK　/　交付档案</Text><Text style={{color:'white',fontSize:24,fontWeight:'600',marginTop:10}}>{active?count+' 份订单':'受邀工作室专用'}</Text></View>}
export function Password({value,onChange}:{value:string;onChange:(v:string)=>void}){const c=useColorScheme()==='dark'?'#eff5f2':'#193d39'
  return <View style={{width:'100%'}}><Text style={{color:c}}>工作室访问码</Text>
    <TextInput accessibilityLabel="工作室访问码" secureTextEntry value={value} autoCapitalize="none" autoCorrect={false} maxLength={128}
      onChangeText={onChange} style={{color:c,height:46,borderColor:c,borderWidth:1,borderRadius:5,paddingHorizontal:10}}/></View>}
