import { Image } from 'react-native'
/** Metro 把合成工程图随应用打包；不依赖外部图片服务。 */
export const previewImage=Image.resolveAssetSource(require('./part-reference.png')).uri
