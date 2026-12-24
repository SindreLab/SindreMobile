import { useContext, useEffect, useRef, useState, type CSSProperties, type PropsWithChildren, type ReactNode } from 'react'
import { Button as TaroButton, Input, Slider as TaroSlider, Switch as TaroSwitch, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { DesignContext } from './design-context'
import { createGesture, resolveTheme, nestTheme, type Design, type TouchPoint } from './design'
import { progressValue, sliderRange, sliderValue, type ButtonProps, type DialogProps, type FieldProps,
  type GestureSurfaceProps, type NoticeProps, type ProgressProps, type SelectProps, type SliderProps,
  type TabsProps, type ThemeProviderProps, type ToastProps, type ToggleProps } from './controls-common'
import './controls.css'

export * from './design'
export type * from './controls-common'
const h5 = process.env.TARO_ENV === 'h5'

function useSystemPreference() {
  const read = () => {
    if(h5 && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return {dark:window.matchMedia('(prefers-color-scheme: dark)').matches, reduced:window.matchMedia('(prefers-reduced-motion: reduce)').matches}
    }
    if(!h5) {
      try { return {dark:Taro.getAppBaseInfo().theme==='dark', reduced:false} } catch { /* 未启动宿主 */ }
    }
    return {dark:false,reduced:false}
  }
  const [pref,setPref]=useState(read)
  useEffect(()=>{
    if(h5 && typeof window !== 'undefined' && typeof window.matchMedia==='function') {
      const color=window.matchMedia('(prefers-color-scheme: dark)'), motion=window.matchMedia('(prefers-reduced-motion: reduce)')
      const changed=()=>setPref(read())
      color.addEventListener?.('change',changed); motion.addEventListener?.('change',changed)
      changed()
      return ()=>{color.removeEventListener?.('change',changed);motion.removeEventListener?.('change',changed)}
    }
    if (!h5) {
      // 微信宿主允许主题变化事件；无此可选能力时保留初始配色。
      const host = Taro as unknown as {onThemeChange?:(fn:(e:{theme:string})=>void)=>void;offThemeChange?:(fn:(e:{theme:string})=>void)=>void}
      const changed=({theme}:{theme:string})=>setPref({dark:theme==='dark',reduced:false})
      host.onThemeChange?.(changed)
      return ()=>host.offThemeChange?.(changed)
    }
  },[])
  return pref
}
export function useTheme(): Design {
  const parent=useContext(DesignContext)
  const [system] = useState<'light'|'dark'>(() => typeof window!=='undefined'&&window.matchMedia?.('(prefers-color-scheme: dark)').matches?'dark':'light')
  return parent ?? resolveTheme({},system)
}
function vars(d: Design) {
  return Object.fromEntries([
    ...Object.entries(d.colors).map(([name,value])=>['--sm-'+name,value]),
    ['--sm-radius',d.radius+'px'],['--sm-s1',d.space+'px'],['--sm-s2',d.space*2+'px'],['--sm-s3',d.space*3+'px'],
    ['--sm-height',d.controlHeight+'px'],['--sm-press',d.duration+'ms'],
    ['--sm-press-ease',d.motion==='spring'?'cubic-bezier(.18,.8,.3,1.3)':'ease-out'],
    ['--sm-press-transform',d.reduced?'none':d.motion==='mechanical'?'translateY(2px)':'translateY(1px) scale(.98)'],
    ['--sm-panel-shadow',d.material==='elevated'?'0 2px 8px rgba(21,28,42,.09)':'none'],
    ...(d.fontFamily?[['--sm-font',d.fontFamily]]:[]),
  ]) as CSSProperties
}
/** 可在根组件或局部区域单独覆盖，不注入全局样式。普通业务可以不配置。 */
export function ThemeProvider({children,...options}: ThemeProviderProps) {
  const pref=useSystemPreference(), parent=useContext(DesignContext)
  const d=resolveTheme(nestTheme(parent,options),pref.dark?'dark':'light',pref.reduced||Boolean(parent?.systemReduced))
  return <DesignContext.Provider value={d}>
    <View className={'sm-ui-scope'+(d.reduced?' sm-ui-no-motion':'')} style={vars(d)}>{children}</View>
  </DesignContext.Provider>
}
/** 统一按压、加载、禁用与语义动作。 */
export function Button({children,onPress,variant='primary',busy=false,disabled=false,label,block=false,pressedFeedback=true}:ButtonProps) {
  const inactive=busy||disabled
  const cls='sm-ui-button sm-ui-'+variant+(block?' sm-ui-block':'')+(!pressedFeedback?' sm-ui-static':'')+(busy?' sm-ui-busy':'')
  const content=<>{busy&&<View className="sm-ui-spinner" />}{children}</>
  if(h5) return <button type="button" className={cls} aria-label={label} aria-busy={busy} disabled={inactive} onClick={()=>{if(!inactive)onPress()}}>{content}</button>
  return <TaroButton className={cls} hoverClass={inactive||!pressedFeedback?'none':'sm-ui-down'} hoverStartTime={0} hoverStayTime={100}
    aria-label={label} aria-busy={busy} disabled={inactive} onClick={()=>{if(!inactive)onPress()}}>{content}</TaroButton>
}
export function IconButton({children,label,variant='quiet',...rest}:ButtonProps & {label:string}) {
  return <View className="sm-ui-icon"><Button label={label} variant={variant} {...rest}>{children}</Button></View>
}
export function Card({children,title,action}:PropsWithChildren<{title?:string;action?:ReactNode}>) {
  return <View className="sm-ui-card">{title&&<View className="sm-ui-card-head"><Text className="sm-ui-title">{title}</Text>{action}</View>}{children}</View>
}
export function TextField({label,value,onChange,placeholder,hint,error,disabled=false,type='text'}:FieldProps) {
  return h5?<label className="sm-ui-field"><span className="sm-ui-label">{label}</span>
    <input className={'sm-ui-input'+(error?' sm-ui-invalid':'')} value={value} disabled={disabled} type={type}
      placeholder={placeholder} aria-invalid={Boolean(error)} onChange={e=>onChange(e.currentTarget.value)} />
    {(error||hint)&&<span className={'sm-ui-hint'+(error?' sm-ui-error-text':'')} role={error?'alert':undefined}>{error||hint}</span>}
  </label>:<View className="sm-ui-field"><Text className="sm-ui-label">{label}</Text>
    <Input className={'sm-ui-input'+(error?' sm-ui-invalid':'')} ariaLabel={label} disabled={disabled} value={value}
      password={type==='password'} placeholder={placeholder} onInput={e=>onChange(e.detail.value)} />
    {(error||hint)&&<Text className={'sm-ui-hint'+(error?' sm-ui-error-text':'')}>{error||hint}</Text>}</View>
}
export function SearchField(props: Omit<FieldProps,'type'>) { return <TextField {...props} /> }
export function Form({children}:PropsWithChildren) { return <View className="sm-ui-form">{children}</View> }

export function Switch({label,checked,onChange,disabled=false,hint}:ToggleProps) {
  const d=useTheme()
  return <View className="sm-ui-setting"><View className="sm-ui-setting-label"><Text className="sm-ui-label">{label}</Text>{hint&&<Text className="sm-ui-hint">{hint}</Text>}</View>
    {h5?<button type="button" className={'sm-ui-switch'+(checked?' sm-ui-checked':'')} aria-label={label} role="switch" aria-checked={checked}
      disabled={disabled} onClick={()=>onChange(!checked)}><span/></button>:
      <TaroSwitch checked={checked} disabled={disabled} color={d.colors.accent} aria-label={label} onChange={e=>onChange(e.detail.value)}/>}</View>
}
export function Checkbox({label,checked,onChange,disabled=false,hint}:ToggleProps) {
  return <View className="sm-ui-setting"><View className="sm-ui-setting-label"><Text className="sm-ui-label">{label}</Text>{hint&&<Text className="sm-ui-hint">{hint}</Text>}</View>
    {h5 ? <button type="button" className={'sm-ui-button sm-ui-'+(checked?'primary':'secondary')} role="checkbox" aria-label={label} aria-checked={checked} disabled={disabled} onClick={()=>onChange(!checked)}>{checked?'✓':'○'}</button> :
      <Button variant={checked?'primary':'secondary'} disabled={disabled} label={label+(checked?'，已选':'，未选')} onPress={()=>onChange(!checked)}>{checked?'✓':'○'}</Button>}
  </View>
}
export function Slider({label,value,min,max,step,onChange,disabled=false}:SliderProps) {
  const d=useTheme()
  const range=sliderRange(min,max,step), v=sliderValue(value,range.min,range.max,range.step)
  return <View className="sm-ui-slider"><View className="sm-ui-setting"><Text className="sm-ui-label">{label}</Text><Text className="sm-ui-number">{v}</Text></View>
    {h5?<input type="range" className="sm-ui-range" aria-label={label} value={v} {...range} disabled={disabled}
      onChange={e=>onChange(sliderValue(Number(e.currentTarget.value),range.min,range.max,range.step))}/>:
      <TaroSlider {...range} value={v} disabled={disabled} aria-label={label} activeColor={d.colors.accent}
        onChanging={e=>onChange(sliderValue(e.detail.value,range.min,range.max,range.step))}
        onChange={e=>onChange(sliderValue(e.detail.value,range.min,range.max,range.step))}/>}</View>
}
export function Tabs({items,value,onChange,label='选择',variant='segmented'}:TabsProps) {
  const style='sm-ui-tabs sm-ui-tabs-'+variant
  return <View className={style} aria-label={label}>{items.map(it=>{
    const selected=it.value===value, cls='sm-ui-tab'+(selected?' sm-ui-tab-selected':'')
    return h5?<button key={it.value} type="button" className={cls} aria-pressed={selected} disabled={it.disabled}
      onClick={()=>onChange(it.value)}>{it.label}</button>:<TaroButton key={it.value} className={cls} disabled={it.disabled}
      hoverClass="sm-ui-down" onClick={()=>onChange(it.value)}>{it.label}</TaroButton>
  })}</View>
}
/** 底部导航的选择语义与标签一致；页面路由仍由宿主管理。 */
export function Navigation(props: Omit<TabsProps,'variant'>) {return <Tabs {...props} variant="bar"/>}
export function Dialog({open,title,description,onClose,footer,children}:DialogProps) {
  const ref=useRef<HTMLDialogElement|null>(null)
  const modalAvailable=h5&&typeof HTMLDialogElement!=='undefined'&&typeof HTMLDialogElement.prototype.showModal==='function'
  useEffect(()=>{
    if(!modalAvailable)return
    const el=ref.current
    if(!el)return
    if(open&&!el.open)el.showModal()
    if(!open&&el.open)el.close()
    return ()=>{if(el.open)el.close()}
  },[open,modalAvailable])
  const body=<><View className="sm-ui-dialog-head"><Text className="sm-ui-dialog-title">{title}</Text><IconButton label="关闭" onPress={onClose}>×</IconButton></View>
    {description&&<Text className="sm-ui-hint">{description}</Text>}
    <View className="sm-ui-dialog-body">{children}</View>{footer&&<View className="sm-ui-dialog-footer">{footer}</View>}</>
  if(modalAvailable)return <dialog ref={ref} className="sm-ui-dialog" aria-label={title}
    onCancel={e=>{e.preventDefault();onClose()}} onClick={e=>{if(e.target===e.currentTarget)onClose()}}><div className="sm-ui-dialog-card">{body}</div></dialog>
  if(!open)return null
  return <View className="sm-ui-overlay"><View className="sm-ui-backdrop" onClick={onClose}/><View className="sm-ui-dialog-card" role="dialog" aria-label={title}>{body}</View></View>
}
export function Select({label,value,items,onChange,placeholder='请选择',disabled=false}:SelectProps) {
  const [open,setOpen]=useState(false), selected=items.find(it=>it.value===value)
  return <View className="sm-ui-field"><Text className="sm-ui-label">{label}</Text>
    <Button block label={label} variant="secondary" disabled={disabled} onPress={()=>setOpen(true)}>{selected?.label??placeholder} <Text className="sm-ui-chevron">⌄</Text></Button>
    <Dialog title={label} open={open} onClose={()=>setOpen(false)}>{items.map(it=><View className="sm-ui-option" key={it.value}>
      <Button block variant={it.value===value?'primary':'quiet'} disabled={it.disabled} onPress={()=>{onChange(it.value);setOpen(false)}}>{it.label}{it.value===value?'  ✓':''}</Button>
    </View>)}</Dialog>
  </View>
}
export function Notice({title,description,tone='neutral',onClose}:NoticeProps) {
  return <View className={'sm-ui-notice sm-ui-tone-'+tone} role="status">
    <View className="sm-ui-notice-copy"><Text className="sm-ui-label">{title}</Text>{description&&<Text className="sm-ui-hint">{description}</Text>}</View>
    {onClose&&<IconButton label="关闭提示" onPress={onClose}>×</IconButton>}
  </View>
}
export function Toast({open,durationMs=4000,onClose,...notice}:ToastProps) {
  const close=useRef(onClose)
  close.current=onClose
  useEffect(()=>{
    if(!open||!onClose||durationMs<=0)return
    const timer=setTimeout(()=>close.current?.(),durationMs)
    return ()=>clearTimeout(timer)
  },[open,durationMs,Boolean(onClose)])
  return open?<View className="sm-ui-toast"><Notice {...notice} onClose={onClose}/></View>:null
}
export function Progress({value,label='进度'}:ProgressProps) {
  const v=progressValue(value)
  return <View className="sm-ui-progress"><View className="sm-ui-setting"><Text className="sm-ui-label">{label}</Text><Text className="sm-ui-number">{v===undefined?'…':Math.round(v)+'%'}</Text></View>
    <View className="sm-ui-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v}>
      <View className={'sm-ui-progress-fill'+(v===undefined?' sm-ui-progress-indeterminate':'')} style={v===undefined?undefined:{width:v+'%'}}/></View></View>
}
export function Skeleton({lines=3}: {lines?:number}) {
  return <View className="sm-ui-skeleton" aria-label="加载中" aria-busy>{Array.from({length:Math.max(1,Math.min(10,Math.floor(lines)||1))},(_,i)=><View key={i} className="sm-ui-skeleton-line" style={{width:i%3===2?'56%':'100%'}}/>)}</View>
}
export function EmptyState({title,description,action}:{title:string;description?:string;action?:ReactNode}) {
  return <View className="sm-ui-empty"><Text className="sm-ui-empty-title">{title}</Text>{description&&<Text className="sm-ui-hint">{description}</Text>}{action}</View>
}
export function ListRow({title,description,onPress,accessory}:{title:string;description?:string;onPress?:()=>void;accessory?:ReactNode}) {
  return <View className="sm-ui-list-row">{onPress?<Button block variant="quiet" onPress={onPress}>{title}{description?' · '+description:''}<Text className="sm-ui-chevron">›</Text></Button>:
    <><View className="sm-ui-setting-label"><Text className="sm-ui-label">{title}</Text>{description&&<Text className="sm-ui-hint">{description}</Text>}</View>{accessory}</>}</View>
}
/** 单指拖动及双指变换只接管显式手势区，不争抢普通页面滚动。 */
export function GestureSurface({children,onGesture,label='手势区域',disabled=false,height=160}:GestureSurfaceProps) {
  const callback=useRef(onGesture),points=useRef(new Map<number,TouchPoint>())
  callback.current=onGesture
  const [gesture]=useState(()=>createGesture(frame=>callback.current(frame)))
  useEffect(()=>{if(disabled){points.current.clear();gesture.finish(true)}},[disabled,gesture])
  useEffect(()=>()=>{points.current.clear();gesture.finish(true)},[gesture])
  if(h5)return <div className="sm-ui-gesture" aria-label={label} style={{height,touchAction:disabled?'auto':'none'}}
    onPointerDown={e=>{if(disabled||e.button!==0)return; e.currentTarget.setPointerCapture?.(e.pointerId);points.current.set(e.pointerId,{id:e.pointerId,x:e.clientX,y:e.clientY}); gesture.update([...points.current.values()])}}
    onPointerMove={e=>{if(!points.current.has(e.pointerId))return;points.current.set(e.pointerId,{id:e.pointerId,x:e.clientX,y:e.clientY});gesture.update([...points.current.values()])}}
    onPointerUp={e=>{if(!points.current.delete(e.pointerId))return;gesture.update([...points.current.values()])}}
    onPointerCancel={()=>{points.current.clear();gesture.finish(true)}}
    onLostPointerCapture={e=>{if(points.current.delete(e.pointerId)){points.current.clear();gesture.finish(true)}}}>{children}</div>
  const touch=(raw:unknown)=>{
    const event=raw as {touches?:readonly {identifier:number;clientX?:number;clientY?:number;pageX?:number;pageY?:number}[]}
    if(!disabled)gesture.update(Array.from(event.touches??[],p=>({id:p.identifier,x:p.clientX??p.pageX??0,y:p.clientY??p.pageY??0})))
  }
  return <View className="sm-ui-gesture" aria-label={label} style={{height}} onTouchStart={touch} onTouchMove={touch}
    onTouchEnd={touch} onTouchCancel={()=>gesture.finish(true)}>{children}</View>
}
