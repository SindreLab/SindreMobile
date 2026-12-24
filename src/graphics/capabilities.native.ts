import type { GraphicsCapabilities } from './geometry'
/** 当前主线的原生实现；轮廓依赖可选的 SVG 宿主，图像编辑使用系统 Image。 */
export function getGraphicsCapabilities():GraphicsCapabilities {
  return {imageAnnotation:'available',outline:'conditional',modelPreview:'unsupported',surfaceMeasure:'unsupported',stlEdit:'conditional'}
}
