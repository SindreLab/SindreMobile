import { createAI, type ClassHead, type ModelAsset } from './index.ts'

type Fileset = { wasmLoaderPath: string; wasmBinaryPath: string }
type Task = { classify(image: TexImageSource): { classifications: ClassHead[] }; close(): void }
/** 官方 @mediapipe/tasks-vision 的窄结构类型。默认包既不安装也不导入它。 */
export interface MediaPipeVision {
  FilesetResolver: { forVisionTasks(root: string): Promise<Fileset> }
  ImageClassifier: { createFromOptions(files: Fileset, options: {
    baseOptions: { modelAssetBuffer: Uint8Array; delegate: 'CPU' | 'GPU' }
    runningMode: 'IMAGE'; maxResults: number
  }): Promise<Task> }
}
const defaultSize = 5434517
const defaultHash = 'bc2ffe19c1118de0c0c2a9088992da5589722656e0fba81421385300a4a34b16'

function assetURL(path: string) {
  const url = new URL(path, location.href)
  if (url.origin !== location.origin || !/^https?:$/.test(url.protocol) || url.username || url.password)
    throw new Error('请使用同源模型和 WASM 静态资源。')
  return url.href
}
async function readDefaultModel(signal: AbortSignal, path: string) {
  const response = await fetch(assetURL(path), { signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
  if (!response.ok || !response.body) throw new Error('本地模型资源不可用。')
  const data = new Uint8Array(defaultSize)
  const reader = response.body.getReader()
  let offset = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value.byteLength > data.length - offset) throw new Error('模型大小超限。')
      data.set(value, offset); offset += value.byteLength
    }
    return data.subarray(0, offset)
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally { reader.releaseLock() }
}

/** 应用启动时配置一次官方 SDK 的懒加载函数。只有预热/推理才会读取本地同源资源。 */
export function createMediaPipeAI(loadSDK: () => Promise<MediaPipeVision>, options: {
  wasmRoot?: string
  modelPath?: string
  model?: ModelAsset
  maxResults?: number
  device?: 'CPU' | 'GPU'
} = {}) {
  const { wasmRoot = '/mediapipe/wasm', modelPath = '/models/efficientnet_lite0_int8.tflite',
    maxResults = 3, device = 'CPU' } = options
  if (!Number.isSafeInteger(maxResults) || (maxResults !== -1 && maxResults < 1)) throw new TypeError('maxResults 必须为正整数或 -1。')
  const model = options.model ?? {
    id: 'efficientnet-lite0', version: 'int8-v1', size: defaultSize, sha256: defaultHash,
    license: 'https://huggingface.co/litert-community/MediaPipe-ImageClassifier-EfficientNet-Lite0',
    load: (signal: AbortSignal) => readDefaultModel(signal, modelPath),
  }
  return createAI<TexImageSource>({
    models: [model],
    backend: {
      name: 'H5',
      available: () => typeof document !== 'undefined' && typeof location !== 'undefined' &&
        typeof WebAssembly !== 'undefined' && !!globalThis.crypto?.subtle,
      async open(bytes, signal) {
        const root = assetURL(wasmRoot).replace(/\/$/, '')
        const sdk = await loadSDK()
        if (signal.aborted) throw new Error('已取消。')
        const files = await sdk.FilesetResolver.forVisionTasks(root)
        if (signal.aborted) throw new Error('已取消。')
        const classifier = await sdk.ImageClassifier.createFromOptions(files, {
          baseOptions: { modelAssetBuffer: bytes, delegate: device }, runningMode: 'IMAGE', maxResults,
        })
        return { classify: image => classifier.classify(image).classifications, close: () => classifier.close() }
      },
    },
  })
}
