import { readLocalModel } from '../mediapipe-web.ts'
import type { ModelAsset } from '../index.ts'
import { cards, getModelSource, type Preset } from '../models/catalog.ts'
export {getModelSource,type Preset} from '../models/catalog.ts'
export function presetModel(key:Preset, directory:string): ModelAsset {
  const {size,sha256,file}=getModelSource(key)
  return { id:key,version:'google-v1',license:'https://developers.google.com/edge/mediapipe/solutions/'+cards[key]+'#models',size,sha256,
    load:(signal,progress)=>readLocalModel(signal,directory.replace(/\/$/,'')+'/'+file,size,progress) }
}
