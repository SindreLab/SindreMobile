import React from 'react'
import { Image, Pressable, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native'
import type { PropsWithChildren } from 'react'
import type { Product } from './model'
import { money } from './model'
const images: Record<string, number> = { ridge:require('./art/ridge.png'), dune:require('./art/dune.png'), tide:require('./art/tide.png'), edition:require('./art/edition.png') }
const usePalette = () => useColorScheme() === 'dark' ? { ink:'#edf1f8',muted:'#aeb9cc',line:'#35423c',accent:'#b2d4c1',tint:'#293831' }
  : { ink:'#1c3027',muted:'#515e55',line:'#d9ded8',accent:'#244c40',tint:'#ebf0e9' }
export function Shell({children}: PropsWithChildren) { return <View style={{flex:1}}>{children}</View> }
export function Cover({id='edition',label}:{id?:string;label:string}) { return <Image accessibilityLabel={label} accessible source={images[id]} resizeMode="cover" style={{width:'100%',aspectRatio:2.7,marginTop:16,borderRadius:6}}/> }
export function Tabs({items,index,onChange}:{items:readonly string[];index:number;onChange:(v:number)=>void}) {
  const c=usePalette()
  return <View style={[s.tabs,{borderColor:c.line}]}>{items.map((label,i)=>
    <Pressable key={i} accessibilityRole="button" accessibilityState={{selected:i===index}}
      onPress={()=>onChange(i)} style={({pressed})=>[s.tab,{borderBottomColor:i===index?c.accent:'transparent',backgroundColor:pressed?c.tint:'transparent'}]}>
      <Text style={{color:i===index?c.accent:c.muted,fontWeight:i===index?'700':'500'}}>{label}</Text></Pressable>)}</View>
}
export function Row({item,onOpen}:{item:Product;onOpen:()=>void}) {
  const c=usePalette()
  return <Pressable accessibilityRole="button" accessibilityLabel={'查看'+item.name} onPress={onOpen}
    style={({pressed})=>[s.row,{borderColor:c.line,backgroundColor:pressed?c.tint:'transparent'}]}>
    <Image source={images[item.id]} style={s.thumb}/><View style={{flex:1,gap:3}}>
      <Text style={{color:c.ink,fontSize:16,fontWeight:'600'}}>{item.name}</Text><Text style={{color:c.muted,fontSize:12}}>{item.spec}</Text>
    </View><Text style={{color:c.ink,fontWeight:'600'}}>{money(item.cents)}</Text>
  </Pressable>
}
export function Query({value,onChange}:{value:string;onChange:(v:string)=>void}) {const c=usePalette();return <TextInput accessibilityLabel="搜索选物" placeholder="搜索名称、规格或编号" value={value}
  onChangeText={onChange} maxLength={80} placeholderTextColor={c.muted} style={[s.query,{color:c.ink,borderColor:c.muted}]}/> }
export function Step({qty,max,name,onChange}:{qty:number;max:number;name:string;onChange:(v:number)=>void}) {
  const c=usePalette()
  const key=(label:string,text:string,value:number,disabled:boolean)=><Pressable accessibilityRole="button" accessibilityLabel={label+name} accessibilityState={{disabled}} disabled={disabled}
    onPress={()=>onChange(value)} style={({pressed})=>[s.key,{backgroundColor:pressed?c.tint:'transparent'}]}><Text style={{fontSize:18,color:disabled?c.muted:c.ink}}>{text}</Text></Pressable>
  return <View style={[s.step,{borderColor:c.line}]}>{key('减少','−',qty-1,qty<=1)}<Text style={{minWidth:22,color:c.ink,textAlign:'center'}}>{qty}</Text>{key('增加','＋',qty+1,qty>=max)}</View>
}
export function MemberCard({name,code}:{name:string;code:string}) {return <View style={s.member}><Text style={s.cardText}>FIELD PRESS　/　PAPER CLUB</Text>
  <Text style={[s.cardText,{fontSize:30,fontWeight:'700',marginVertical:12}]}>{name}</Text><Text style={s.cardText}>{code}</Text></View>}
const s=StyleSheet.create({
 tabs:{flexDirection:'row',marginTop:10,borderBottomWidth:StyleSheet.hairlineWidth},tab:{flex:1,minWidth:44,minHeight:46,alignItems:'center',justifyContent:'center',borderBottomWidth:2},
 row:{flexDirection:'row',gap:13,alignItems:'center',minHeight:78,paddingVertical:8,borderBottomWidth:StyleSheet.hairlineWidth},
 thumb:{width:68,height:58,borderRadius:4},query:{height:46,fontSize:16,paddingHorizontal:12,borderRadius:6,borderWidth:1},
 step:{alignSelf:'flex-start',alignItems:'center',flexDirection:'row',borderRadius:6,borderWidth:1},key:{height:44,width:44,justifyContent:'center',alignItems:'center'},
 member:{marginTop:14,padding:20,borderRadius:7,backgroundColor:'#244c40'},cardText:{fontSize:12,color:'#f5f1df',letterSpacing:1}
})
