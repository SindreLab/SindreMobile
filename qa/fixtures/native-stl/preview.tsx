import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl'
import { PanResponder, StyleSheet, Text, useColorScheme, View } from 'react-native'
import { Action } from 'sindremobile'
import { type ModelProps } from 'sindremobile/graphics'
import palette from '../../../../src/theme/native-tokens.json'
import { previewHeight } from '../../../../src/graphics/geometry'
import { createStlRenderer, HOME, requireSTL, type Pose } from './renderer'

export const SimPhase = createContext(0)
type Result = { message: string; ready: boolean }
const useColors = () => palette[useColorScheme() === 'dark' ? 'dark' : 'light']
const failure = (e: unknown) => e instanceof Error ? e.message.slice(0, 140) : '无法预览。'

export function ExpoStlPreview({ src, maxBytes, height, label }: ModelProps) {
  const input = useMemo(() => {
    try { return requireSTL(src, maxBytes) } catch (e) { return failure(e) }
  }, [src, maxBytes])
  const c = useColors()
  if (typeof input === 'string') return <Text style={{ color: c.muted }}>{input} 可切回二维。</Text>
  return <Surface bytes={input} height={previewHeight(height)} label={label ?? 'STL 模型'} />
}

function Surface({ bytes, height, label }: { bytes: ArrayBuffer; height: number; label: string }) {
  const [gl, setGL] = useState<ExpoWebGLRenderingContext | null>(null)
  const [result, setResult] = useState<Result>({ message: '正在准备原生画布…', ready: false })
  const c = useColors(), dark = useColorScheme() === 'dark', phase = useContext(SimPhase)
  const pose = useRef<Pose>(HOME), start = useRef<Pose>(HOME)
  const draw = useRef<() => void>(() => {}), lighting = useRef(dark)
  lighting.current = dark
  const drag = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, move) => Math.abs(move.dx) + Math.abs(move.dy) > 4,
    onPanResponderGrant: () => { start.current = pose.current },
    onPanResponderMove: (_, move) => {
      pose.current = { yaw: start.current.yaw - move.dx * .014,
        pitch: Math.max(-1.25, Math.min(1.25, start.current.pitch + move.dy * .012)) }
      draw.current()
    },
  }), [])
  useEffect(() => {
    if (gl) return
    const clock = setTimeout(() => setResult({
      message: '没有可用的原生图形上下文，可切回二维。', ready: false }), 3500)
    return () => clearTimeout(clock)
  }, [gl])
  useEffect(() => {
    if (!gl) return
    let engine: ReturnType<typeof createStlRenderer> | undefined
    let frame: number | undefined
    let alive = true
    const stopped = (e: unknown) => {
      // 合成样例的运行证据；不含任何用户文件或身份数据。
      console.info('NATIVE_STL_ERROR', failure(e))
      setResult({ message: '原生三维不可用：' + failure(e) + ' 可切回二维。', ready: false })
      draw.current = () => {}
    }
    try {
      engine = createStlRenderer(gl, bytes)
      engine.draw(pose.current, lighting.current)
      setResult({ message: engine.triangles + ' 个三角面 · ' + engine.api, ready: true })
      draw.current = () => {
        if (!alive || frame !== undefined) return
        frame = requestAnimationFrame(() => {
          frame = undefined
          try { engine?.draw(pose.current, lighting.current) } catch (error) { stopped(error) }
        })
      }
    } catch (error) { stopped(error) }
    return () => {
      alive = false
      if (frame !== undefined) cancelAnimationFrame(frame)
      draw.current = () => {}
      try { engine?.dispose() } catch {}
    }
  }, [gl, bytes])
  useEffect(() => { draw.current() }, [dark])
  useEffect(() => {
    if (phase === 1) { pose.current = { yaw: HOME.yaw + 1.07, pitch: HOME.pitch - .17 }; draw.current() }
    if (phase === 2) { pose.current = HOME; draw.current() }
  }, [phase])
  const action = (reset: boolean) => {
    pose.current = reset ? HOME : { ...pose.current, yaw: pose.current.yaw + .72 }
    draw.current()
  }
  return <View style={layout.root}>
    <View {...drag.panHandlers} accessible accessibilityRole="image" accessibilityLabel={label}
      style={[layout.stage, { height, backgroundColor: c.field }]}>
      <GLView pointerEvents="none" style={layout.canvas} onContextCreate={setGL} />
    </View>
    <View style={layout.buttons}>
      <Action busy={!result.ready} onPress={() => action(false)}>向右旋转</Action>
      <Action secondary busy={!result.ready} onPress={() => action(true)}>复位视角</Action>
    </View>
    <Text accessibilityLiveRegion="polite" style={[layout.caption, { color: c.muted }]}>{result.message}</Text>
  </View>
}
const layout = StyleSheet.create({
  root: { width: '100%', minWidth: 0, gap: 8 },
  stage: { width: '100%', overflow: 'hidden', borderRadius: 10 },
  canvas: { flex: 1 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  caption: { fontSize: 12, lineHeight: 17 },
})
