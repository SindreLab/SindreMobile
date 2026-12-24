import type { GraphicsCapabilities } from './geometry'
export type { GraphicsSupport, GraphicsCapabilities } from './geometry'
/** 只检查特性与适配入口，不创建 WebGL 上下文或读取文件。conditional 仍须等宿主或实际加载成功。 */
export function getGraphicsCapabilities():GraphicsCapabilities {
  if(process.env.TARO_ENV==='h5'){
    const canGL=typeof WebGL2RenderingContext!=='undefined'
    return {imageAnnotation:'available',outline:'available',modelPreview:canGL?'conditional':'unsupported',surfaceMeasure:canGL?'conditional':'unsupported',stlEdit:'conditional'}
  }
  if(process.env.TARO_ENV==='weapp')return {imageAnnotation:'available',outline:'conditional',modelPreview:'unsupported',surfaceMeasure:'unsupported',stlEdit:'conditional'}
  return {imageAnnotation:'unsupported',outline:'unsupported',modelPreview:'unsupported',surfaceMeasure:'unsupported',stlEdit:'unsupported'}
}
