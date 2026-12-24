import {useEffect,useState,type ReactNode} from 'react'
import type {createMembership} from './index'
type Access=Pick<ReturnType<typeof createMembership>,'hasAccess'>
/** 只控制展示，不负责鉴权。更换账号/功能立即隐藏旧内容，不会短暂泄露上一个账号的视图。 */
export function RequireMembership({membership,feature,children,loading,denied,error}:{membership:Access;feature:string;children:ReactNode;loading?:ReactNode;denied?:ReactNode;error?:ReactNode}){
 const [key,setKey]=useState<{access:Access;feature:string;outcome:'allow'|'deny'|'error'}|null>(null)
 useEffect(()=>{let live=true;const c=new AbortController()
  membership.hasAccess(feature,c.signal).then(ok=>{if(live)setKey({access:membership,feature,outcome:ok?'allow':'deny'})},
    ()=>{if(live)setKey({access:membership,feature,outcome:'error'})})
  return()=>{live=false;c.abort()}
 },[membership,feature])
 const current=key?.access===membership&&key.feature===feature?key.outcome:undefined
 return <>{current==='allow'?children:current==='deny'?denied:current==='error'?error:loading}</>
}
