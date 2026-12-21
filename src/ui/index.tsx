import { useState, type PropsWithChildren, type ReactNode } from 'react'
import { Button, Input, Text, View } from '@tarojs/components'
import '../theme/tokens.css'
import './theme.css'

type WithTitle = PropsWithChildren<{ title: string }>
/** 共享页面骨架；标题保持一级，业务可按需提供品牌署名和说明。 */
export function Screen({ title, caption, brand, children }: WithTitle & { caption?: string; brand?: string }) {
  const content = <View className="sm-shell">
    {process.env.TARO_ENV === 'h5' ? <h1 className="sm-title">{title}</h1> : <Text className="sm-title">{title}</Text>}
    {caption && <Text className="sm-caption">{caption}</Text>}
    {children}{brand && <Text className="sm-brand">{brand}</Text>}
  </View>
  return process.env.TARO_ENV === 'h5' ? <main className="sm-page">{content}</main> :
    <View className="sm-page">{content}</View>
}
/** 列表标题可放轻量工具；普通分组中，输入与短操作可随空间同排或换行。 */
export function Group({ title, children, action, variant = 'panel' }: WithTitle & { action?: ReactNode; variant?: 'panel' | 'list' }) {
  return <View className={'sm-group sm-group-' + variant}><View className="sm-group-head">
    {process.env.TARO_ENV === 'h5' ? <h2 className="sm-label">{title}</h2> : <Text className="sm-label">{title}</Text>}
    {action}</View><View className="sm-group-body">{children}</View></View>
}
/** 普通行的说明在标题下一行，共用左对齐；可选 tone 用于空、忙、错误及降级等状态。 */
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
/** 分组已经注明“编号”时可省略可见标签，仍保留读屏名称。 */
export function ManualInput({ value, onChange, label }: { value: string; onChange: (s: string) => void; label?: string }) {
  const accessibleLabel = label ?? '编号'
  if (process.env.TARO_ENV === 'h5') return <label className="sm-input-wrap">
    {label && <span className="sm-input-label">{label}</span>}
    <input className="sm-input" value={value} maxLength={256} aria-label={accessibleLabel}
      placeholder="输入编号" onChange={e => onChange(e.currentTarget.value)} /></label>
  return <View className="sm-input-wrap">{label && <Text className="sm-input-label">{label}</Text>}
    <Input className="sm-input" maxlength={256} value={value} ariaLabel={accessibleLabel}
      placeholder="输入编号" onInput={e => onChange(e.detail.value)} /></View>
}
