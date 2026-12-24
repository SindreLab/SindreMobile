import type { GraphicsCapabilities } from './geometry'
/** 当前主线的原生实现；SVG、GLView 均是可选宿主；此查询不会挂载引擎或访问文件。 */
export function getGraphicsCapabilities():GraphicsCapabilities {
  return {imageAnnotation:'available',outline:'conditional',modelPreview:'conditional',surfaceMeasure:'conditional',stlEdit:'conditional'}
}
