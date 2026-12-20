import type { PropsWithChildren } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native'

import { SafeAreaView } from 'react-native-safe-area-context'
import colors from '../.generated/theme.json'

// 只把共享语义映射到 RN 控件；配色由 Metro 从主线 CSS 变量生成，不维护两套色表。
const useTheme = () => colors[useColorScheme() === 'dark' ? 'dark' : 'light']
type Title = PropsWithChildren<{title:string}>
export function Screen({title,caption,brand='SINDRE MOBILE',children}:Title & {caption:string;brand?:string}) {
  const c=useTheme()
  return <SafeAreaView style={{flex:1,backgroundColor:c.paper}}><ScrollView contentContainerStyle={s.screen}>
    <View style={s.shell}><Text style={[s.brand,{color:c.accent}]}>{brand}</Text>
      <Text accessibilityRole="header" style={[s.title,{color:c.ink}]}>{title}</Text>
      <Text style={{color:c.muted}}>{caption}</Text>{children}</View>
  </ScrollView></SafeAreaView>
}
export function Group({title,children}:Title) { const c=useTheme()
  return <View style={[s.group,{borderColor:c.line,backgroundColor:c.panel}]}>
    <Text style={[s.heading,{color:c.ink}]}>{title}</Text>{children}</View>
}
export function Entry({title,note}:{title:string;note?:string}) { const c=useTheme()
  return <View style={[s.entry,{borderColor:c.line}]}><Text style={{color:c.ink,fontSize:16}}>{title}</Text>
    {note && <Text style={{color:c.muted}}>{note}</Text>}</View>
}
export function Action({children,onPress,busy=false,secondary=false}:PropsWithChildren<{onPress:()=>void;busy?:boolean;secondary?:boolean}>) {
  const c=useTheme()
  return <Pressable accessibilityRole="button" accessibilityState={{busy,disabled:busy}} disabled={busy} onPress={onPress}
    style={({pressed})=>[s.action,{backgroundColor:secondary?c.panel:c.accent,borderColor:secondary?c.line:c.accent,opacity:busy ? .55 : pressed ? .78 : 1}]}>
    <Text style={[s.heading,{color:secondary?c.accent:c.onAccent}]}>{children}</Text></Pressable>
}
export function ManualInput({value,onChange,label}:{value:string;onChange:(s:string)=>void;label:string}) { const c=useTheme()
  return <View style={s.inputWrap}><Text style={{color:c.muted}}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} maxLength={256}
      placeholder="输入编号" placeholderTextColor={c.muted} style={[s.input,{color:c.ink,borderColor:c.line,backgroundColor:c.paper}]}/></View>
}
const s=StyleSheet.create({
  screen:{flexGrow:1,paddingHorizontal:16,paddingTop:24,paddingBottom:32},
  shell:{width:'100%',maxWidth:520,alignSelf:'center'},brand:{letterSpacing:1.7,fontSize:12,fontWeight:'700'},
  title:{marginTop:20,marginBottom:6,fontSize:32,fontWeight:'700'},heading:{fontSize:15,fontWeight:'700'},
  group:{marginTop:24,padding:16,borderRadius:14,borderWidth:1},entry:{paddingVertical:12,borderBottomWidth:1},
  action:{minHeight:46,marginTop:16,alignItems:'center',justifyContent:'center',borderRadius:9,borderWidth:1},
  inputWrap:{marginTop:16},input:{minHeight:44,paddingHorizontal:12,borderWidth:1,borderRadius:7,fontSize:16},
})
