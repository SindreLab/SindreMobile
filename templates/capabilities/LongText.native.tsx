import {Text,TextInput,View,useColorScheme} from 'react-native'
export function LongText({label,value,edit}:{label:string;value:string;edit?:(v:string)=>void}){
 const dark=useColorScheme()==='dark',color=dark?'#edf2f0':'#243c36'
 return <View style={{width:'100%'}}><Text style={{color}}>{label}</Text>
 {edit?<TextInput multiline accessibilityLabel={label} autoCorrect={false} autoCapitalize="none" value={value} onChangeText={edit} maxLength={32768}
 style={{color,minHeight:68,borderWidth:1,borderColor:'#80968f',padding:8,borderRadius:6}}/>:<Text selectable style={{color}}>{value}</Text>}</View>
}
