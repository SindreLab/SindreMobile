import { useContext, useMemo, useState } from 'react'
import { StyleSheet, Text, useColorScheme, View } from 'react-native'
import palette from '../theme/native-tokens.json'
import { fitPaths, getSvgOutline, previewHeight, type DrawingProps, type ModelProps } from './geometry'
import { NativeOutlineBackend, NativeThreeBackend } from './outline-provider'
export { NativeGraphicsProvider } from './outline-provider'
export { createNativeSTLViewer } from './native-stl-viewer'
export type { NativeSTLSourceOptions } from './native-stl-viewer'
export type { Outline, DrawingProps, ModelProps, ModelMeasurement, ModelPoint } from './geometry'

export { ImageAnnotator } from './image-annotator.native'
export { getImageDistance } from './annotation'
export type { ImageAnnotatorProps, ImageMark, ImagePoint, PixelSpacing } from './annotation'

const useColors = () => palette[useColorScheme() === 'dark' ? 'dark' : 'light']

function GraphicStatus({ message }: { message: string }) {
  const c = useColors()
  return <View style={[styles.status, { backgroundColor: c.field }]}>
    <Text accessibilityLiveRegion="polite" style={[styles.text, { color: c.muted }]}>{message}</Text>
  </View>
}

/** 原生绘图使用业务传入的同一条线，视口改变不修改输入坐标。 */
export function LineDrawing({ paths, label = '二维轮廓', height: requested }: DrawingProps) {
  const backend = useContext(NativeOutlineBackend), c = useColors()
  const height = previewHeight(requested)
  const [width, setWidth] = useState(0)
  const drawing = useMemo(() => {
    try {
      const fit = fitPaths(paths)
      return fit ? getSvgOutline(fit) : null
    } catch { return 'invalid' as const }
  }, [paths])
  if (!drawing || drawing === 'invalid') {
    return <GraphicStatus message={drawing === 'invalid' ? '轮廓坐标无效。' : '暂无可显示的轮廓。'} />
  }
  if (!backend) return <GraphicStatus message="此应用未启用二维轮廓预览。" />
  const { svg: Svg, path: Path } = backend
  // SVG 用户单位是归一坐标。把 2 个逻辑像素折算为视口单位，模型比例变化不会突然变粗。
  const strokeWidth = 2 * Math.max(drawing.width / Math.max(1, width), drawing.height / height)
  return <View accessible accessibilityRole="image" accessibilityLabel={label}
    onLayout={e => setWidth(e.nativeEvent.layout.width)}
    style={[styles.canvas, { height, backgroundColor: c.field }]}>
    {width > 0 && <Svg width="100%" height="100%" viewBox={drawing.viewBox} preserveAspectRatio="xMidYMid meet">
      {drawing.paths.map((d, i) => <Path key={i} d={d} fill="none" stroke={c.accent}
        strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />)}
    </Svg>}
  </View>
}

/** 未注册三维后端时不下载文件，注册后使用宿主选择的渲染组件。 */
export function ThreeViewer(props: ModelProps) {
  const Backend = useContext(NativeThreeBackend)
  if (Backend) return <Backend {...props} />
  return <GraphicStatus message="原生三维预览暂未开放，可切回二维轮廓。" />
}

const styles = StyleSheet.create({
  canvas: { width: '100%', flexShrink: 1, minWidth: 0, overflow: 'hidden', borderRadius: 10 },
  status: { width: '100%', borderRadius: 10, padding: 14 },
  text: { fontSize: 14, lineHeight: 21 },
})
export { editImage, composeImage } from './image-processing'
export type { PixelImage, ImageLayer, PixelEdit } from './image-processing'
export { chartLines } from './chart'
export { editTriangleMesh, createMeshBoolean } from './mesh'
export type { TriangleMesh, MeshEdit, MeshBrush, MeshBoolean, MeshBooleanOptions } from './mesh'
export { editSTL } from './edit-stl'
export type { STLEdit } from './portable-stl'
export { getGraphicsCapabilities } from './capabilities.native'
export type { GraphicsSupport, GraphicsCapabilities } from './geometry'

export {imageTools,setImageEditor} from './image-tools'
export {qrcode} from './qrcode'
