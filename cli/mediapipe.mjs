import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getModelSource } from '../src/ai/models/catalog.ts'

/** No native SDK is linked without an explicitly provided model. Only validated binaries enter the app. */
export function stageMediaPipe(root, host, classifierFile, visionDirectory) {
  if (!classifierFile && !visionDirectory) return false
  const models=[]
  if(classifierFile) models.push([classifierFile,'efficientnet_lite0_int8.tflite',5434517,'bc2ffe19c1118de0c0c2a9088992da5589722656e0fba81421385300a4a34b16'])
  if(visionDirectory) {
    if(!statSync(visionDirectory).isDirectory())throw Error('MediaPipe 模型目录无效。')
    for(const key of ['hand','gesture','face','faceLandmarks','pose','object','segment','embed']){
      const {file,size,sha256}=getModelSource(key),path=join(visionDirectory,file)
      if(existsSync(path))models.push([path,file,size,sha256])
    }
    if(!models.length || (classifierFile&&models.length===1))throw Error('目录中没有受支持的可选视觉模型。')
  }
  const validated=models.map(([path,file,size,sha])=>{
    const stat=statSync(path)
    if(!stat.isFile()||stat.size!==size)throw Error('MediaPipe 预置模型大小不匹配。')
    const bytes=readFileSync(path)
    if(createHash('sha256').update(bytes).digest('hex')!==sha)throw Error('MediaPipe 预置模型 SHA-256 不匹配。')
    return [file,bytes]
  })
  const dest=join(host,'modules','sindre-mediapipe')
  cpSync(join(root,'templates','mediapipe'),dest,{recursive:true,errorOnExist:true,force:false})
  mkdirSync(join(dest,'assets'));mkdirSync(join(dest,'ios','Resources'))
  for(const [name,bytes] of validated){writeFileSync(join(dest,'assets',name),bytes,{flag:'wx'});writeFileSync(join(dest,'ios','Resources',name),bytes,{flag:'wx'})}
  return true
}
