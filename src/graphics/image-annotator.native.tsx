import { useState } from 'react'
import { Image, Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native'
import palette from '../theme/native-tokens.json'
import { fitImage, imageOverlays, imagePointAt, type ImageAnnotatorProps } from './annotation'
import { useImageMarks } from './use-image-marks'
import { previewHeight } from './geometry'
import { Action } from '../ui/index.native'

function NativeCanvas({props,size,width,height}:{props:ImageAnnotatorProps;size:[number,number];width:number;height:number}) {
  const c=palette[useColorScheme()==='dark'?'dark':'light'],e=useImageMarks(props,...size),v=fitImage(...size,width,height)
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={(props.label??'图像')+'标注画布'}
      accessibilityHint={e.hint} style={[styles.overlay,{height}]} disabled={!v}
      onPress={event=>{const {locationX,locationY}=event.nativeEvent,p=v&&imagePointAt(v,locationX,locationY);if(p)e.pick(p)}}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {v&&imageOverlays(v,e.marks,e.start).map((g,i)=><View key={i} style={[g.kind==='dot'?styles.dot:styles.line,
          {left:g.left,top:g.top,width:g.width,height:g.height,transform:[{rotate:g.angle+'rad'}]}]}/>)}
      </View>
    </Pressable>
    <View style={styles.tools}><View style={[styles.group,{backgroundColor:c.field}]}>
      {(['distance','point'] as const).map(m=><Pressable key={m} accessibilityRole="button" accessibilityState={{selected:m===e.mode}}
        onPress={()=>e.setMode(m)} style={({pressed})=>[styles.button,{backgroundColor:pressed?c['tint-press']:m===e.mode?c.paper:c.field}]}>
        <Text style={{color:m===e.mode?c.ink:c.muted,fontWeight:m===e.mode?'600':'400'}}>{m==='distance'?'测距':'标记点'}</Text></Pressable>)}</View>
      <View style={styles.history}><Pressable accessibilityRole="button" disabled={!e.canUndo} accessibilityState={{disabled:!e.canUndo}} onPress={e.undo}
        style={({pressed})=>[styles.button,{opacity:e.canUndo?1:.45,backgroundColor:pressed?c.tint:undefined}]}><Text style={{color:c.muted}}>{e.start?'取消起点':'撤销'}</Text></Pressable>
        <Pressable accessibilityRole="button" disabled={!e.canRedo} accessibilityState={{disabled:!e.canRedo}} onPress={e.redo}
          style={({pressed})=>[styles.button,{opacity:e.canRedo?1:.45,backgroundColor:pressed?c.tint:undefined}]}><Text style={{color:c.muted}}>重做</Text></Pressable></View></View>
    <View accessibilityLiveRegion="polite" style={styles.tools}><Text style={{color:c.muted}}>{e.hint}</Text>
      <Text style={{color:c.ink,fontWeight:'600',fontVariant:['tabular-nums']}}>{e.reading}</Text></View>
  </>
}
function NativeSource(props:ImageAnnotatorProps) {
  const c=palette[useColorScheme()==='dark'?'dark':'light'],height=previewHeight(props.height)
  const [size,setSize]=useState<[number,number]|null>(null),[width,setWidth]=useState(0),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0)
  return <View style={styles.frame} onLayout={e=>setWidth(e.nativeEvent.layout.width)}>
    <View style={{height,backgroundColor:c.field,borderRadius:10,overflow:'hidden',alignItems:'center',justifyContent:'center'}}>
      {!failed&&!!props.src&&<Image key={attempt} source={{uri:props.src}} resizeMode="contain" accessibilityLabel={props.label??'参考图'} style={StyleSheet.absoluteFill}
        onLoad={e=>{const {width:w,height:h}=e.nativeEvent.source;if(w>0&&h>0)setSize([w,h]);else setFailed(true)}} onError={()=>setFailed(true)}/>}
      {!size&&<Text style={{color:c.muted}}>{failed||!props.src?'无法读取图像。':'正在读取图像…'}</Text>}
      {failed&&<Action secondary onPress={()=>{setFailed(false);setAttempt(v=>v+1)}}>重试图像</Action>}
    </View>
    {size&&!failed&&<NativeCanvas props={props} size={size} width={width} height={height}/>}
  </View>
}
/** 原生 Image 与 View 覆盖层；不需要 WebView、SVG 或额外图形依赖。 */
export function ImageAnnotator(props:ImageAnnotatorProps) {return <NativeSource key={props.src} {...props}/>}
const styles=StyleSheet.create({
  frame:{width:'100%',minWidth:0,position:'relative'},overlay:{position:'absolute',top:0,left:0,right:0},
  dot:{position:'absolute',backgroundColor:'#eef8ff',borderWidth:2,borderColor:'#062e58',borderRadius:4},
  line:{position:'absolute',backgroundColor:'#062e58'},tools:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',justifyContent:'space-between',gap:4,marginTop:6},
  group:{flexDirection:'row',padding:2,borderRadius:9},history:{flexDirection:'row'},button:{minHeight:44,minWidth:44,paddingHorizontal:7,alignItems:'center',justifyContent:'center',borderRadius:7},
})
