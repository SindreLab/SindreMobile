import { createContext, createElement, type JSXElementConstructor, type PropsWithChildren } from 'react'
import type { ModelProps } from './geometry'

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
type NativeViewer = JSXElementConstructor<ModelProps>
type Options = (Backend | { svg?: undefined; path?: undefined }) & { three?: NativeViewer }
export const NativeOutlineBackend = createContext<Backend | null>(null)
export const NativeThreeBackend = createContext<NativeViewer | null>(null)

/** 原生宿主可分别启用二维和三维；默认无需安装任一引擎。同套业务仍使用相同组件。 */
export function NativeGraphicsProvider({ svg, path, three, children }: PropsWithChildren<Options>) {
  const outline = svg && path ? { svg, path } : null
  return createElement(NativeOutlineBackend.Provider, { value: outline },
    createElement(NativeThreeBackend.Provider, { value: three ?? null }, children))
}
