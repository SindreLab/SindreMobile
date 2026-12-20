import type { PropsWithChildren } from 'react'
import { Button, Input, Text, View } from '@tarojs/components'
import '../theme/tokens.css'
import './theme.css'

type WithTitle = PropsWithChildren<{ title: string }>
/** 页面标题、内容区和通用视觉变量：<Screen title="项目手记">…</Screen>。 */
export function Screen({ title, caption, brand = 'SINDRE MOBILE', children }: WithTitle & { caption: string; brand?: string }) {
  return <View className="sm-page"><View className="sm-shell">
    <View className="sm-signature"><View className="sm-mark" /><Text>{brand}</Text></View>
    <Text className="sm-title">{title}</Text><Text className="sm-caption">{caption}</Text>{children}
  </View></View>
}
/** 内容分区：<Group title="最近更新">…</Group>。 */
export function Group({ title, children }: WithTitle) {
  return <View className="sm-group"><Text className="sm-label">{title}</Text>{children}</View>
}
/** 紧凑列表行：<Entry title="改进网络" note="刚刚" />。 */
export function Entry({ title, note }: { title: string; note?: string }) {
  return <View className="sm-entry"><Text className="sm-entry-title">{title}</Text>{note && <Text className="sm-note">{note}</Text>}</View>
}
/** <Action onPress={refresh}>刷新</Action>；busy 同步禁用，避免重复请求。 */
export function Action({ children, onPress, busy = false, secondary = false }: PropsWithChildren<{
  onPress: () => void; busy?: boolean; secondary?: boolean
}>) {
  const className = 'sm-action' + (secondary ? ' sm-secondary' : '')
  // Taro 的 H5 自定义按钮不提供原生键盘语义；预览端使用真正的按钮。
  if (process.env.TARO_ENV === 'h5') return <button type="button" className={className}
    disabled={busy} aria-busy={busy} onClick={onPress}>{children}</button>
  return <Button className={className} hoverClass="sm-pressed"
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
