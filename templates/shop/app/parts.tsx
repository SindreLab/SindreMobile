import { Button, Image, Input, Text, View } from '@tarojs/components'
import type { PropsWithChildren } from 'react'
import type { Product } from './model'
import { money } from './model'
import ridge from './art/ridge.png'
import dune from './art/dune.png'
import tide from './art/tide.png'
import edition from './art/edition.png'
import './shop.css'

const art: Record<string, string> = { ridge, dune, tide, edition }
export function Shell({ children }: PropsWithChildren) { return <View className="fp">{children}</View> }
export function Cover({ id = 'edition', label }: { id?: string; label: string }) {
  return <View className="fp-cover"><Image className="fp-cover-img" src={art[id]} mode="aspectFill" ariaLabel={label}/></View>
}

function Press({label,className,onClick,disabled=false,selected,children}: PropsWithChildren<{label:string;className:string;onClick:()=>void;disabled?:boolean;selected?:boolean}>) {
  if (process.env.TARO_ENV === 'h5') return <button type="button" aria-label={label} aria-pressed={selected} className={className} disabled={disabled} onClick={onClick}>{children}</button>
  return <Button className={className} ariaLabel={label + (selected?'，已选':'')} disabled={disabled} onClick={onClick}>{children}</Button>
}

type TabsProps = { items: readonly string[]; index: number; onChange: (index: number) => void }
export function Tabs({ items, index, onChange }: TabsProps) {
  return <View className="fp-tabs">{items.map((label,i) =>
    <Press key={i} className={'fp-tab' + (i === index ? ' fp-selected' : '')}
      label={label} selected={i === index} onClick={() => onChange(i)}>{label}</Press>)}</View>
}
export function Row({ item, onOpen }: { item: Product; onOpen: () => void }) {
  return <Press className="fp-row" label={'查看' + item.name} onClick={onOpen}>
    <Image className="fp-thumb" src={art[item.id]} mode="aspectFill"/>
    <View className="fp-text"><Text className="fp-name">{item.name}</Text><Text className="fp-spec">{item.spec}</Text></View>
    <Text className="fp-price">{money(item.cents)}</Text>
  </Press>
}
export function Query({ value,onChange }: { value:string; onChange:(s:string)=>void }) {
  if (process.env.TARO_ENV === 'h5') return <input className="fp-query" aria-label="搜索选物" placeholder="搜索名称、规格或编号" value={value} maxLength={80} onChange={e => onChange(e.target.value)}/>
  return <Input className="fp-query" ariaLabel="搜索选物" placeholder="搜索名称、规格或编号" value={value} maxlength={80} onInput={e => onChange(e.detail.value)}/>
}
type StepProps = { qty:number; max:number; name:string; onChange:(n:number)=>void }
export function Step({ qty,max,name,onChange }:StepProps) {
  return <View className="fp-step">
    <Press className="fp-step-key" disabled={qty <= 1} label={'减少' + name} onClick={() => onChange(qty-1)}>−</Press>
    <Text className="fp-digits">{qty}</Text>
    <Press className="fp-step-key" disabled={qty >= max} label={'增加' + name} onClick={() => onChange(qty+1)}>＋</Press>
  </View>
}
export function MemberCard({ name, code }: { name:string; code:string }) {
  return <View className="fp-member"><Text className="fp-m-kicker">FIELD PRESS　/　PAPER CLUB</Text>
    <Text className="fp-m-name">{name}</Text><Text className="fp-m-code">{code}</Text></View>
}
