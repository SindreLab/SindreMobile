import { createContext, useContext, useEffect, useState } from 'react'
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import palette from '../theme/native-tokens.json'
import { utcDay, type ActionProps, type EntryProps, type GroupProps, type ManualInputProps, type ScreenProps } from './common'

const useColors = () => palette[useColorScheme() === 'dark' ? 'dark' : 'light']
const ReduceMotion = createContext(true)

/** 同一业务页在原生使用系统安全区、系统字体与颜色偏好。 */
export function Screen({ title, caption, brand, children }: ScreenProps) {
  const c = useColors()
  const [reduced, setReduced] = useState(true)
  useEffect(() => {
    let active = true
    let changed = false
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', value => { changed = true; setReduced(value) })
    AccessibilityInfo.isReduceMotionEnabled().then(value => { if (active && !changed) setReduced(value) }, () => {})
    return () => { active = false; sub.remove() }
  }, [])
  return <SafeAreaView style={[styles.page, { backgroundColor: c.paper }]}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
      <ReduceMotion.Provider value={reduced}><View style={styles.shell}>
        <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>{title}</Text>
        {caption && <Text style={[styles.caption, { color: c.muted }]}>{caption}</Text>}
        {children}{brand && <Text style={[styles.brand, { color: c.muted }]}>{brand}</Text>}
      </View></ReduceMotion.Provider>
    </ScrollView>
  </SafeAreaView>
}

export function Group({ title, action, children, variant = 'panel' }: GroupProps) {
  const c = useColors()
  return <View style={styles.group}>
    <View style={[styles.header, variant === 'list' && styles.listHeader]}>
      <Text accessibilityRole="header" style={[styles.label, { color: c.ink }]}>{title}</Text>{action}
    </View>
    <View style={variant === 'panel' ? styles.panel : undefined}>{children}</View>
  </View>
}

export function Entry({ title, note, timestamp, tone }: EntryProps) {
  const c = useColors()
  if (tone) return <View style={[styles.status, tone === 'error' && { backgroundColor: c['alert-bg'], borderRadius: 10, paddingHorizontal: 12 }]}>
    <Text accessibilityLiveRegion="polite" accessibilityRole={tone === 'error' ? 'alert' : undefined}
      style={[styles.caption, { color: tone === 'error' ? c.alert : c.muted }]}>{title}</Text>
    {tone === 'loading' && <View style={[styles.progress, { backgroundColor: c.line }]} />}
  </View>
  const day = utcDay(timestamp)
  return <View style={[styles.entry, { borderBottomColor: c.line }]}>
    <Text style={[styles.entryTitle, { color: c.ink }]}>{title}</Text>
    {(day || note) && <View style={styles.meta}>
      {day && <Text style={[styles.note, { color: c.muted }]}>{day}</Text>}
      {note && <Text style={[styles.note, { color: c.muted }]}>{note}</Text>}
    </View>}
  </View>
}

/** 由系统认定有效触点之后执行；取消不会触发。减少动效时只改变颜色。 */
export function Action({ children, onPress, busy = false, secondary = false }: ActionProps) {
  const c = useColors()
  const reduced = useContext(ReduceMotion)
  const [focused, setFocused] = useState(false)
  return <Pressable accessibilityRole="button" accessibilityState={{ busy, disabled: busy }}
    disabled={busy} onPress={onPress} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    style={({ pressed }) => [
      styles.action, secondary && styles.secondary,
      { backgroundColor: busy ? c.tint : secondary ? (pressed ? c['tint-press'] : 'transparent') : (pressed ? c['accent-press'] : c.accent),
        borderColor: focused ? c.focus : 'transparent' },
      pressed && !busy && !reduced && styles.pressed,
    ]}>
    <Text style={[styles.actionText, secondary && styles.secondaryText, { color: secondary || busy ? c.muted : c['on-accent'] }]}>{children}</Text>
  </Pressable>
}

export function ManualInput({ value, onChange, label }: ManualInputProps) {
  const c = useColors()
  const [focused, setFocused] = useState(false)
  return <View style={styles.inputWrap}>{label && <Text style={[styles.inputLabel, { color: c.muted }]}>{label}</Text>}
    <TextInput accessibilityLabel={label ?? '编号'} value={value} onChangeText={onChange} maxLength={256}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} autoCapitalize="none" autoCorrect={false}
      placeholder="输入编号" placeholderTextColor={c.muted}
      style={[styles.input, { color: c.ink, borderColor: focused ? c.focus : c['control-line'], backgroundColor: c.field }]} />
  </View>
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  scroll: { flexGrow: 1, paddingVertical: 24, paddingHorizontal: 18 },
  shell: { width: '100%', maxWidth: 512, alignSelf: 'center' },
  title: { fontSize: 29, lineHeight: 38, fontWeight: '700', letterSpacing: -.6 },
  caption: { fontSize: 14, lineHeight: 21 },
  brand: { fontSize: 14, lineHeight: 21, marginTop: 24 },
  group: { marginTop: 24 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  listHeader: { minHeight: 44 },
  panel: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 8, marginTop: 8 },
  label: { flexShrink: 1, fontSize: 17, lineHeight: 24, fontWeight: '700' },
  entry: { minHeight: 58, paddingVertical: 11, gap: 2, borderBottomWidth: StyleSheet.hairlineWidth },
  entryTitle: { fontSize: 16, lineHeight: 23, fontWeight: '500' },
  meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  note: { fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  status: { width: '100%', paddingVertical: 10 },
  progress: { width: '36%', height: 4, borderRadius: 2, marginTop: 8 },
  action: { minWidth: 44, minHeight: 48, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 2, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  secondary: { minHeight: 44, paddingHorizontal: 8 },
  secondaryText: { fontSize: 14, lineHeight: 20 },
  pressed: { transform: [{ translateY: 1 }, { scale: .98 }] },
  inputWrap: { flexGrow: 1, flexShrink: 1, flexBasis: 118, minWidth: 0 },
  inputLabel: { marginBottom: 4, fontSize: 14, lineHeight: 21 },
  input: { minHeight: 48, paddingHorizontal: 12, borderWidth: 1, borderRadius: 10, fontSize: 16 },
})
