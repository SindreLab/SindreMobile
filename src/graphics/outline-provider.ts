import { createContext, createElement, type JSXElementConstructor, type PropsWithChildren } from 'react'

/** 最小 SVG 宿主契约；图形 SDK 不导入第三方原生依赖。 */
type Svg = JSXElementConstructor<PropsWithChildren<{
  width: '100%'
  height: '100%'
  viewBox: string
  preserveAspectRatio: 'xMidYMid meet'
}>>
type Path = JSXElementConstructor<{
  d: string
  fill: 'none'
  stroke: string
  strokeWidth: number
  strokeLinecap: 'round'
  strokeLinejoin: 'round'
}>
type Backend = { svg: Svg; path: Path }
export const NativeOutlineBackend = createContext<Backend | null>(null)

/** Expo 宿主可选接入 SVG，只配置一次；业务仍用同一个 LineDrawing。 */
export function NativeGraphicsProvider({ svg, path, children }: PropsWithChildren<Backend>) {
  return createElement(NativeOutlineBackend.Provider, { value: { svg, path } }, children)
}
