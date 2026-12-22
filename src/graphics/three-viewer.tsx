import { Text, View } from '@tarojs/components'
import { type ModelProps } from './geometry'

/** 微信与原生尚无已验三维适配。不请求模型或伪装成三维渲染，2D 入口独立可用。 */
export function ThreeViewer({label='三维模型'}:ModelProps) {
  return <View className="sm-graphic-message"><Text>{label}：当前平台尚未接入三维预览。</Text></View>
}
