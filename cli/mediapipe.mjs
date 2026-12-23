import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** 不设路径完全不启用；显式提供官方模型时才把模块交给 Expo autolinking。 */
export function stageMediaPipe(root, host, modelFile) {
  if (!modelFile) return false
  const info = statSync(modelFile)
  if (!info.isFile() || info.size !== 5434517) throw Error('MediaPipe 预置模型大小不匹配。')
  const data = readFileSync(modelFile)
  if (createHash('sha256').update(data).digest('hex') !== 'bc2ffe19c1118de0c0c2a9088992da5589722656e0fba81421385300a4a34b16')
    throw Error('MediaPipe 预置模型 SHA-256 不匹配。')
  const dest = join(host, 'modules', 'sindre-mediapipe')
  cpSync(join(root, 'templates', 'mediapipe'), dest, { recursive: true, errorOnExist: true, force: false })
  mkdirSync(join(dest, 'assets'))
  writeFileSync(join(dest, 'assets', 'efficientnet_lite0_int8.tflite'), data, { flag: 'wx' })
  return true
}
