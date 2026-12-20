import { useState, type PropsWithChildren, type ReactNode } from 'react'
import { Button, Input, Text, View } from '@tarojs/components'
import '../theme/tokens.css'
import './theme.css'

type WithTitle = PropsWithChildren<{ title: string }>
/** 共享页面骨架；品牌和业务标题各保留一层，不做装饰性大卡片。 */
export function Screen({ title, caption, brand = 'SINDRE MOBILE', children }: WithTitle & { caption: string; brand?: string }) {
  return <View className="sm-page"><View className="sm-shell">
    <View className="sm-signature"><View className="sm-mark" /><Text>{brand}</Text></View>
    {process.env.TARO_ENV === 'h5' ? <h1 className="sm-title">{title}</h1> : <Text className="sm-title">{title}</Text>}
    <Text className="sm-caption">{caption}</Text>{children}
  </View></View>
}
/** 分区标题旁可放低强调的工具动作；list 预留内容高度，panel 突出输入或操作。 */
export function Group({ title, children, action, variant = 'panel' }: WithTitle & { action?: ReactNode; variant?: 'panel' | 'list' }) {
  return <View className={'sm-group sm-group-' + variant}><View className="sm-group-head">
    {process.env.TARO_ENV === 'h5' ? <h2 className="sm-label">{title}</h2> : <Text className="sm-label">{title}</Text>}
    {action}</View><View className="sm-group-body">{children}</View></View>
}
/** 普通行的说明与主标题分列；可选 tone 用于空、忙、错误及降级等状态。 */
export function Entry({ title, note, tone }: { title: string; note?: string; tone?: 'info' | 'loading' | 'error' }) {
  if (tone) {
    const className = 'sm-status sm-status-' + tone
    return process.env.TARO_ENV === 'h5' ? <div className={className} role="status" aria-live="polite">{title}</div> :
      <View className={className}><Text>{title}</Text></View>
  }
  return <View className="sm-entry"><Text className="sm-entry-title">{title}</Text>{note && <Text className="sm-note">{note}</Text>}</View>
}
/** 主操作与辅助操作复用 44px 触区；仅原生命中后执行，不在按下时抢发动作。 */
export function Action({ children, onPress, busy = false, secondary = false }: PropsWithChildren<{
  onPress: () => void; busy?: boolean; secondary?: boolean
}>) {
  const [pressed, setPressed] = useState(false)
  const className = 'sm-action' + (secondary ? ' sm-secondary' : '') + (busy ? ' sm-busy' : '') + (!busy && pressed ? ' sm-pressed' : '')
  // 触屏浏览器不会稳定保持 :active；失去捕获、滑动取消、失焦都要立即复位。
  if (process.env.TARO_ENV === 'h5') return <button type="button" className={className} disabled={busy} aria-busy={busy}
    onPointerDown={e => { if (e.isPrimary && e.button === 0) setPressed(true) }}
    onTouchStart={() => setPressed(true)} onTouchEnd={() => setPressed(false)} onTouchCancel={() => setPressed(false)}
    onPointerUp={() => setPressed(false)} onPointerCancel={() => setPressed(false)} onPointerLeave={() => setPressed(false)}
    onLostPointerCapture={() => setPressed(false)} onBlur={() => setPressed(false)}
    onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') setPressed(true) }}
    onKeyUp={() => setPressed(false)} onClick={onPress}>{children}</button>
  return <Button className={className} hoverClass="sm-pressed" hoverStartTime={0} hoverStayTime={90}
    disabled={busy} aria-busy={busy} onClick={onPress}>{children}</Button>
}
/** <ManualInput value={value} onChange={setValue} label="编号" />。 */
export function ManualInput({ value, onChange, label }: { value: string; onChange: (s: string) => void; label: string }) {
  if (process.env.TARO_ENV === 'h5') return <label className="sm-input-wrap">
    <span className="sm-input-label">{label}</span><input className="sm-input" value={value} maxLength={256}
      placeholder="输入编号" onChange={e => onChange(e.currentTarget.value)} /></label>
  return <View className="sm-input-wrap"><Text className="sm-input-label">{label}</Text>
    <Input className="sm-input" maxlength={256} value={value} ariaLabel={label}
      placeholder="输入编号" onInput={e => onChange(e.detail.value)} /></View>
}
