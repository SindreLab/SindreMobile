import { Children, useContext, useEffect, useRef, useState, type PropsWithChildren, type ReactNode } from 'react'
import {
  AccessibilityInfo, ActivityIndicator, Animated, Modal, Pressable, StyleSheet, Text, TextInput,
  View, Switch as NativeSwitch, ScrollView, useColorScheme, type LayoutChangeEvent,
  type GestureResponderEvent, type ViewStyle,
} from 'react-native'
import { DesignContext } from './design-context'
import { createGesture, resolveTheme, nestTheme, type Design } from './design'
import { progressValue, sliderRange, sliderValue, type ButtonProps, type DialogProps, type FieldProps,
  type GestureSurfaceProps, type NoticeProps, type ProgressProps, type SelectProps, type SliderProps,
  type TabsProps, type ThemeProviderProps, type ToastProps, type ToggleProps } from './controls-common'

export * from './design'
export type * from './controls-common'

function useSystemPreference() {
  const mode=useColorScheme()==='dark'?'dark':'light'
  const [reduced,setReduced]=useState(true)
  useEffect(()=>{
    let active=true,changed=false
    const sub=AccessibilityInfo.addEventListener('reduceMotionChanged',value=>{changed=true;setReduced(value)})
    AccessibilityInfo.isReduceMotionEnabled().then(value=>{if(active&&!changed)setReduced(value)},()=>{})
    return ()=>{active=false;sub.remove()}
  },[])
  return {mode,reduced} as const
}
/** 未包 ThemeProvider 的调用仍按系统主题。每个控件不创建原生宿主监听。 */
export function useTheme():Design {
  const parent=useContext(DesignContext)
  const mode=useColorScheme()==='dark'?'dark':'light'
  return parent??resolveTheme({},mode,true)
}
export function ThemeProvider({children,...options}:ThemeProviderProps) {
  const pref=useSystemPreference(),parent=useContext(DesignContext)
  const d=resolveTheme(nestTheme(parent,options),pref.mode,pref.reduced||Boolean(parent?.systemReduced))
  return <DesignContext.Provider value={d}><View style={{flex:1,backgroundColor:d.colors.paper}}>{children}</View></DesignContext.Provider>
}
function Label({children,muted=false}:PropsWithChildren<{muted?:boolean}>) {
  const d=useTheme()
  return <Text style={{fontFamily:d.fontFamily,fontSize:muted?12.5:14,lineHeight:muted?19:21,
    fontWeight:muted?'400':'600',color:muted?d.colors.muted:d.colors.ink,flexShrink:1}}>{children}</Text>
}
function press(d:Design,pressed:boolean,disabled:boolean):ViewStyle {
  return pressed&&!disabled&&!d.reduced?{transform:d.motion==='mechanical'?[{translateY:2}]:[{translateY:1},{scale:.98}]}:{}
}
/** Native-driver motion never owns the click or hardware permission. */
function usePressMotion(design:Design,suppressed:boolean) {
  const [scale]=useState(()=>new Animated.Value(1))
  const [down]=useState(()=>new Animated.Value(0))
  useEffect(()=>{ if(suppressed||design.reduced){scale.stopAnimation();down.stopAnimation();scale.setValue(1);down.setValue(0)} },[suppressed,design.reduced,scale,down])
  useEffect(()=>()=>{scale.stopAnimation();down.stopAnimation()},[scale,down])
  function move(pressed:boolean) {
    if(suppressed||design.reduced) return
    const target=pressed?(design.motion==='mechanical'?1:.98):1
    const y=pressed?(design.motion==='mechanical'?2:1):0
    const motion=pressed||design.motion!=='spring'
      ? Animated.timing(scale,{toValue:target,duration:pressed?Math.min(100,design.duration):design.duration,useNativeDriver:true})
      : Animated.spring(scale,{toValue:target,damping:18,stiffness:230,mass:.7,useNativeDriver:true})
    Animated.parallel([motion,Animated.timing(down,{toValue:y,duration:pressed?80:Math.min(160,design.duration),useNativeDriver:true})]).start()
  }
  return {style:{transform:[{translateY:down},{scale}]}, start:()=>move(true),end:()=>move(false)}
}
export function Button({children,onPress,variant='primary',busy=false,disabled=false,label,block=false,pressedFeedback=true}:ButtonProps) {
  const d=useTheme(), c=d.colors, inactive=busy||disabled
  const [focused,setFocused]=useState(false)
  const motion=usePressMotion(d,inactive||!pressedFeedback)
  const fg=variant==='primary'?c['on-accent']:variant==='danger'?c.alert:c.ink
  return <Animated.View style={[{alignSelf:block?'stretch':'flex-start'},motion.style]}><Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled:inactive,busy}} disabled={inactive}
    onPress={onPress} onPressIn={motion.start} onPressOut={motion.end} onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)} style={({pressed})=>[
      s.button,{borderRadius:d.radius,minHeight:d.controlHeight,
        backgroundColor:variant==='primary'?(pressed?c['accent-press']:c.accent):variant==='danger'?c['alert-bg']:variant==='secondary'?c.surface:'transparent',
        borderColor:focused?c.focus:variant==='secondary'?c.line:variant==='danger'?c.alert:'transparent',
        opacity:inactive ? .56 : 1,alignSelf:block?'stretch':'flex-start'},
      variant==='primary'&&!inactive&&!pressed&&{elevation:1,shadowOpacity:.13,shadowRadius:2,shadowOffset:{width:0,height:1},shadowColor:'#000000'},
    ]}>
    {busy&&(d.reduced?<View style={{width:12,height:12,borderRadius:6,borderWidth:2,borderColor:fg,borderRightColor:'transparent'}}/>:<ActivityIndicator color={fg} size="small"/>)}
    {Children.map(children,child=>typeof child==='string'||typeof child==='number'?<Text style={{fontSize:14,lineHeight:20,fontFamily:d.fontFamily,color:fg,fontWeight:'600',flexShrink:1,textAlign:'center'}}>{child}</Text>:child)}
  </Pressable></Animated.View>
}
export function IconButton({children,label,variant='quiet',...rest}:ButtonProps&{label:string}) {
  return <Button label={label} variant={variant} {...rest}>{children}</Button>
}
export function Card({children,title,action}:PropsWithChildren<{title?:string;action?:ReactNode}>) {
  const d=useTheme()
  return <View style={{padding:d.space*2,borderRadius:d.radius,backgroundColor:d.colors.surface,borderWidth:StyleSheet.hairlineWidth,borderColor:d.colors.line,
    ...(d.material==='elevated'?{elevation:1,shadowColor:'#000',shadowOpacity:.08,shadowOffset:{width:0,height:2},shadowRadius:4}:{})}}>
    {title&&<View style={[s.row,{marginBottom:d.space*2}]}><Text accessibilityRole="header" style={{fontSize:17,fontWeight:'700',color:d.colors.ink,fontFamily:d.fontFamily,flexShrink:1}}>{title}</Text>{action}</View>}
    {children}
  </View>
}
export function TextField({label,value,onChange,placeholder,hint,error,disabled=false,type='text'}:FieldProps) {
  const d=useTheme(),c=d.colors,[focus,setFocus]=useState(false)
  return <View style={s.col}><Label>{label}</Label>
    <TextInput accessibilityLabel={label} accessibilityState={{disabled}} editable={!disabled} secureTextEntry={type==='password'}
      value={value} placeholder={placeholder} placeholderTextColor={c.muted} autoCapitalize="none"
      onFocus={()=>setFocus(true)} onBlur={()=>setFocus(false)} onChangeText={onChange}
      style={{borderRadius:d.radius,minHeight:d.controlHeight,borderWidth:1,borderColor:error?c.alert:focus?c.focus:c['control-line'],
        backgroundColor:c.field,fontSize:16,fontFamily:d.fontFamily,color:c.ink,paddingHorizontal:12,opacity:disabled ? .56 : 1}}/>
    {(error||hint)&&<Text accessibilityRole={error?'alert':undefined} style={{fontSize:12.5,color:error?c.alert:c.muted,fontFamily:d.fontFamily}}>{error||hint}</Text>}
  </View>
}
export function SearchField(props:Omit<FieldProps,'type'>){return <TextField {...props}/>}
export function Form({children}:PropsWithChildren){const d=useTheme();return <View style={{gap:d.space*2}}>{children}</View>}
export function Switch({label,checked,onChange,disabled=false,hint}:ToggleProps) {
  const d=useTheme(),c=d.colors
  return <View style={[s.row,{minHeight:47}]}>
    <View style={s.flex}><Label>{label}</Label>{hint&&<Label muted>{hint}</Label>}</View>
    <NativeSwitch accessibilityLabel={label} value={checked} onValueChange={onChange} disabled={disabled}
      trackColor={{true:c.accent,false:c.tint}} thumbColor="#fff" ios_backgroundColor={c['control-line']}/>
  </View>
}
export function Checkbox({label,checked,onChange,disabled=false,hint}:ToggleProps) {
  const d=useTheme(), c=d.colors
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{checked,disabled}} disabled={disabled}
    onPress={()=>onChange(!checked)} style={({pressed})=>[s.row,{minHeight:44,opacity:disabled ? .56 : 1},press(d,pressed,disabled)]}>
    <View style={s.flex}><Label>{label}</Label>{hint&&<Label muted>{hint}</Label>}</View>
    <View style={{borderWidth:1,borderRadius:5,width:24,height:24,backgroundColor:checked?c.accent:c.field,borderColor:checked?c.accent:c['control-line'],alignItems:'center',justifyContent:'center'}}>
      <Text style={{color:c['on-accent'],fontWeight:'700'}}>{checked?'✓':''}</Text>
    </View>
  </Pressable>
}
export function Slider({label,value,min,max,step,onChange,disabled=false}:SliderProps) {
  const d=useTheme(), c=d.colors, range=sliderRange(min,max,step)
  const [width,setWidth]=useState(0)
  const v=sliderValue(value,range.min,range.max,range.step), fraction=(v-range.min)/(range.max-range.min)
  const emit=(x:number)=>{if(width>0&&!disabled)onChange(sliderValue(range.min+Math.max(0,Math.min(1,x/width))*(range.max-range.min),range.min,range.max,range.step))}
  const layout=(e:LayoutChangeEvent)=>setWidth(e.nativeEvent.layout.width)
  const adjust=(ev:GestureResponderEvent)=>emit(ev.nativeEvent.locationX)
  return <View style={s.col}><View style={s.row}><Label>{label}</Label><Text style={{fontSize:13,color:c.muted,fontVariant:['tabular-nums']}}>{v}</Text></View>
    <View accessible accessibilityRole="adjustable" accessibilityLabel={label} accessibilityState={{disabled}}
      accessibilityValue={{min:range.min,max:range.max,now:v,text:String(v)}}
      accessibilityActions={[{name:'increment'},{name:'decrement'}]}
      onAccessibilityAction={e=>{const action=e.nativeEvent.actionName;if(!disabled&&(action==='increment'||action==='decrement'))onChange(sliderValue(v+(action==='increment'?range.step:-range.step),range.min,range.max,range.step))}}
      onLayout={layout} onStartShouldSetResponder={()=>!disabled} onMoveShouldSetResponder={()=>!disabled}
      onResponderGrant={adjust} onResponderMove={adjust} style={{height:44,justifyContent:'center',opacity:disabled ? .6 : 1}}>
      <View pointerEvents="none" style={{height:5,borderRadius:3,backgroundColor:c.tint}}><View style={{width:fraction*100+'%',height:5,borderRadius:3,backgroundColor:c.accent}}/></View>
      <View pointerEvents="none" style={{position:'absolute',left:fraction*100+'%',marginLeft:-9,width:18,height:18,borderRadius:9,backgroundColor:c.surface,borderWidth:2,borderColor:c.accent,elevation:2}}/>
    </View></View>
}
export function Tabs({items,value,onChange,label='选择',variant='segmented'}:TabsProps) {
  const d=useTheme(),c=d.colors
  return <View accessibilityLabel={label} style={{flexDirection:'row',backgroundColor:variant==='bar'?c.surface:c.tint,borderRadius:d.radius,borderWidth:StyleSheet.hairlineWidth,borderColor:c.line,gap:3,padding:3}}>
    {items.map(it=><Pressable key={it.value} accessibilityRole="tab" accessibilityState={{selected:it.value===value,disabled:it.disabled}}
      disabled={it.disabled} onPress={()=>onChange(it.value)} style={({pressed})=>[{minHeight:44,padding:5,flex:1,borderRadius:Math.max(2,d.radius-3),
        alignItems:'center',justifyContent:'center',backgroundColor:it.value===value?c.surface:'transparent',opacity:it.disabled ? .56 : 1},
        it.value===value&&{elevation:1,shadowColor:'#000',shadowOpacity:.1,shadowRadius:3,shadowOffset:{width:0,height:1}},press(d,pressed,Boolean(it.disabled))]}>
      <Text style={{fontSize:13,fontWeight:it.value===value?'700':'500',color:it.value===value?c.ink:c.muted,fontFamily:d.fontFamily,textAlign:'center'}}>{it.label}</Text>
    </Pressable>)}
  </View>
}
export function Navigation(props:Omit<TabsProps,'variant'>){return <Tabs {...props} variant="bar"/>}
export function Dialog({open,title,description,onClose,footer,children}:DialogProps) {
  const d=useTheme(),c=d.colors
  return <Modal visible={open} transparent animationType={d.reduced?'none':'fade'} onRequestClose={onClose} statusBarTranslucent>
    <View style={s.modal}>
      <Pressable accessibilityLabel="关闭弹窗" onPress={onClose} style={s.backdrop}/>
      <View accessibilityViewIsModal style={{width:'100%',maxWidth:400,maxHeight:'85%',padding:18,borderRadius:d.radius+4,backgroundColor:c.surface,borderColor:c.line,borderWidth:StyleSheet.hairlineWidth,elevation:12}}>
        <View style={s.row}><Text accessibilityRole="header" style={{fontSize:19,fontWeight:'700',color:c.ink,fontFamily:d.fontFamily,flexShrink:1}}>{title}</Text><IconButton label="关闭" onPress={onClose}>×</IconButton></View>
        {description&&<Label muted>{description}</Label>}
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{gap:8,paddingVertical:12}}>{children}</ScrollView>
        {footer&&<View style={{flexDirection:'row',justifyContent:'flex-end',flexWrap:'wrap',gap:8}}>{footer}</View>}
      </View>
    </View>
  </Modal>
}
export function Select({label,value,items,onChange,placeholder='请选择',disabled=false}:SelectProps){
  const [open,setOpen]=useState(false), selected=items.find(it=>it.value===value)
  return <View style={s.col}><Label>{label}</Label>
    <Button block label={label} variant="secondary" disabled={disabled} onPress={()=>setOpen(true)}>{(selected?.label??placeholder)+'  ⌄'}</Button>
    <Dialog title={label} open={open} onClose={()=>setOpen(false)}>{items.map(it=><Button key={it.value} block
      variant={it.value===value?'primary':'quiet'} disabled={it.disabled} onPress={()=>{onChange(it.value);setOpen(false)}}>{it.label+(it.value===value?'  ✓':'')}</Button>)}</Dialog>
  </View>
}
export function Notice({title,description,tone='neutral',onClose}:NoticeProps) {
  const d=useTheme(),c=d.colors
  const [fg,bg]=tone==='success'?[c.success,c['success-bg']]:tone==='warning'?[c.warning,c['warning-bg']]:tone==='error'?[c.alert,c['alert-bg']]:[c.ink,c.surface]
  return <View accessibilityLiveRegion="polite" style={[s.row,{padding:12,borderRadius:d.radius,borderWidth:StyleSheet.hairlineWidth,borderColor:c.line,backgroundColor:bg}]}>
    <View style={s.flex}><Text style={{fontSize:14,fontWeight:'600',color:fg,fontFamily:d.fontFamily}}>{title}</Text>{description&&<Text style={{fontSize:12.5,lineHeight:19,color:c.muted,fontFamily:d.fontFamily}}>{description}</Text>}</View>
    {onClose&&<IconButton label="关闭提示" onPress={onClose}>×</IconButton>}
  </View>
}
export function Toast({open,durationMs=4000,onClose,...notice}:ToastProps) {
  const close=useRef(onClose);close.current=onClose
  useEffect(()=>{if(!open||!onClose||durationMs<=0)return;const timer=setTimeout(()=>close.current?.(),durationMs);return()=>clearTimeout(timer)},[open,durationMs,Boolean(onClose)])
  return open?<View style={{position:'absolute',left:16,right:16,bottom:16,alignSelf:'center',maxWidth:400,zIndex:101,elevation:8}}><Notice {...notice} onClose={onClose}/></View>:null
}
export function Progress({value,label='进度'}:ProgressProps) {
  const d=useTheme(),c=d.colors,v=progressValue(value)
  const [position]=useState(()=>new Animated.Value(v??36))
  useEffect(()=>{
    position.stopAnimation()
    if(d.reduced||v===undefined)position.setValue(v??36)
    else Animated.timing(position,{toValue:v,duration:150,useNativeDriver:false}).start()
    return ()=>position.stopAnimation()
  },[position,v,d.reduced])
  return <View style={{gap:8}} accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={v===undefined?{text:'进行中'}:{min:0,max:100,now:v}}>
    <View style={s.row}><Label>{label}</Label><Label muted>{v===undefined?'…':Math.round(v)+'%'}</Label></View>
    <View style={{height:6,borderRadius:3,backgroundColor:c.tint,overflow:'hidden'}}><Animated.View style={{height:6,width:position.interpolate({inputRange:[0,100],outputRange:['0%','100%']}),backgroundColor:c.accent,borderRadius:3}}/></View>
  </View>
}
export function Skeleton({lines=3}:{lines?:number}) {
  const d=useTheme(), [alpha]=useState(()=>new Animated.Value(1))
  useEffect(()=>{
    alpha.setValue(1)
    if(d.reduced)return
    const loop=Animated.loop(Animated.sequence([
      Animated.timing(alpha,{toValue:.56,duration:780,useNativeDriver:true}),
      Animated.timing(alpha,{toValue:1,duration:820,useNativeDriver:true}),
    ]))
    loop.start()
    return()=>loop.stop()
  },[alpha,d.reduced])
  return <Animated.View accessibilityLabel="加载中" accessibilityState={{busy:true}} style={{gap:8,opacity:alpha}}>{Array.from({length:Math.max(1,Math.min(10,Math.floor(lines)||1))},(_,i)=><View key={i} style={{height:12,borderRadius:4,width:i%3===2?'56%':'100%',backgroundColor:d.colors.tint}}/>)}</Animated.View>
}
export function EmptyState({title,description,action}:{title:string;description?:string;action?:ReactNode}) {
  const d=useTheme()
  return <View style={{alignItems:'center',gap:8,padding:20}}><Text style={{fontSize:16,fontWeight:'600',color:d.colors.ink,fontFamily:d.fontFamily,textAlign:'center'}}>{title}</Text>{description&&<Label muted>{description}</Label>}{action}</View>
}
export function ListRow({title,description,onPress,accessory}:{title:string;description?:string;onPress?:()=>void;accessory?:ReactNode}) {
  const d=useTheme()
  const content=<><View style={s.flex}><Label>{title}</Label>{description&&<Label muted>{description}</Label>}</View>{accessory}{onPress&&<Text style={{fontSize:22,color:d.colors.muted}}>›</Text>}</>
  const row=[s.row,{minHeight:49,borderBottomWidth:StyleSheet.hairlineWidth,borderBottomColor:d.colors.line}]
  return onPress?<Pressable accessibilityRole="button" onPress={onPress} style={({pressed})=>[row,press(d,pressed,false)]}>{content}</Pressable>:<View style={row}>{content}</View>
}
export function GestureSurface({children,onGesture,label='手势区域',disabled=false,height=160}:GestureSurfaceProps) {
  const d=useTheme(),callback=useRef(onGesture);callback.current=onGesture
  const [gesture]=useState(()=>createGesture(frame=>callback.current(frame)))
  useEffect(()=>{if(disabled)gesture.finish(true)},[disabled,gesture])
  useEffect(()=>()=>gesture.finish(true),[gesture])
  const onTouch=(event:GestureResponderEvent)=>gesture.update(event.nativeEvent.touches.map(p=>({id:Number(p.identifier),x:p.pageX,y:p.pageY})))
  return <View accessibilityLabel={label} style={{height,backgroundColor:d.colors.tint,borderColor:d.colors.line,borderWidth:1,borderRadius:d.radius,alignItems:'center',justifyContent:'center',overflow:'hidden'}}
    onStartShouldSetResponder={()=>!disabled} onMoveShouldSetResponder={()=>!disabled} onResponderGrant={onTouch}
    onResponderMove={onTouch} onTouchEnd={e=>{if(!disabled)onTouch(e)}} onResponderRelease={()=>gesture.finish()}
    onResponderTerminate={()=>gesture.finish(true)}>{children}</View>
}
const s=StyleSheet.create({
  button:{flexDirection:'row',alignItems:'center',justifyContent:'center',gap:6,minWidth:44,paddingHorizontal:15,paddingVertical:8,borderWidth:1},
  row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},
  col:{gap:6},flex:{flex:1,gap:2},modal:{flex:1,alignItems:'center',justifyContent:'center',padding:18},
  backdrop:{position:'absolute',top:0,left:0,right:0,bottom:0,backgroundColor:'rgba(11,17,25,.46)'},
})
