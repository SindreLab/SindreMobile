import type { PropsWithChildren, ReactNode } from 'react'
import type { GestureFrame, ThemeOptions } from './design'

export type ThemeProviderProps = PropsWithChildren<ThemeOptions>
export type Tone = 'neutral'|'success'|'warning'|'error'
export type Variant = 'primary'|'secondary'|'quiet'|'danger'
export type ButtonProps = PropsWithChildren<{onPress:()=>void; variant?:Variant; disabled?:boolean; busy?:boolean; label?:string; block?:boolean; pressedFeedback?:boolean}>
export type FieldProps = {label:string; value:string; onChange:(value:string)=>void; placeholder?:string; hint?:string; error?:string; disabled?:boolean; type?:'text'|'password'}
export type Choice = {value:string;label:string;disabled?:boolean}
export type TabsProps = {items:readonly Choice[];value:string;onChange:(value:string)=>void; label?:string; variant?:'segmented'|'bar'}
export type ToggleProps = {label:string; checked:boolean; onChange:(checked:boolean)=>void; disabled?:boolean; hint?:string}
export type SliderProps = {label:string; value:number; min?:number; max?:number; step?:number; onChange:(value:number)=>void; disabled?:boolean}
export type SelectProps = {label:string;value:string;items:readonly Choice[]; onChange:(value:string)=>void; placeholder?:string;disabled?:boolean}
export type DialogProps = PropsWithChildren<{open:boolean;title:string;description?:string;onClose:()=>void;footer?:ReactNode}>
export type NoticeProps = {title:string;description?:string;tone?:Tone;onClose?:()=>void}
export type ToastProps = NoticeProps & {open:boolean;durationMs?:number}
export type ProgressProps = {value?:number;label?:string}
export type GestureSurfaceProps = PropsWithChildren<{onGesture:(frame:GestureFrame)=>void; label?:string; disabled?:boolean; height?:number}>

/** 步长、上下限和无效数值统一防护，不让输入异常生成 NaN 控件。 */
export function sliderRange(min=0,max=100,step=1) {
  const low=Number.isFinite(min)?min:0, high=Number.isFinite(max)&&max>low?max:low+100
  const increment=Number.isFinite(step)&&step>0?Math.min(step,high-low):1
  return {min:low,max:high,step:increment}
}
export function sliderValue(value:number,min:number,max:number,step:number) {
  if(!Number.isFinite(value)) return min
  if(value<=min) return min
  if(value>=max) return max
  return Math.max(min,Math.min(max,Number((min+Math.round((value-min)/step)*step).toPrecision(12))))
}
export function progressValue(value?:number) {
  return typeof value==='number'&&Number.isFinite(value)?Math.max(0,Math.min(100,value)):undefined
}
