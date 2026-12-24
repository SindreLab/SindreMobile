import { createAI, type ClassHead, type ModelAsset } from '../index.ts'

/** 原生输入为应用已经取得的 JPEG/PNG 字节；不申请相册或相机权限、不接收远程 URL。 */
export interface NativeVisionBridge {
  supported(): boolean
  readDefaultModel(): Promise<Uint8Array>
  sha256(bytes: Uint8Array): Promise<string>
  open(model: Uint8Array, maxResults: number): Promise<string>
  classify(handle: string, image: Uint8Array): Promise<ClassHead[]>
  close(handle: string): Promise<void>
}
export interface NativeVisionOptions {
  /** 宿主按实际授权返回值；Google SDK 可能发送使用指标，不会发送图像。默认不加载。 */
  allowsUsageMetrics?: () => boolean
  maxResults?: number
  model?: ModelAsset
}

/** 平台绑定只提供原生运算。预热、完整性校验、缓存、重试和释放沿用 createAI。 */
export function bindNativeMediaPipe(getModule: () => NativeVisionBridge | null, {
  allowsUsageMetrics, maxResults = 3, model,
}: NativeVisionOptions = {}) {
  if (!Number.isSafeInteger(maxResults) || (maxResults !== -1 && maxResults < 1))
    throw new TypeError('maxResults 必须为正整数或 -1。')
  const enabled = () => allowsUsageMetrics?.() === true
  const module = () => {
    const native = getModule()
    if (!native || !enabled()) throw new Error('原生图像分类未启用。')
    return native
  }
  const defaultModel: ModelAsset = {
    id: 'efficientnet-lite0', version: 'int8-v1', size: 5434517,
    sha256: 'bc2ffe19c1118de0c0c2a9088992da5589722656e0fba81421385300a4a34b16',
    license: 'https://huggingface.co/litert-community/MediaPipe-ImageClassifier-EfficientNet-Lite0',
    load: () => module().readDefaultModel(),
  }
  return createAI<Uint8Array>({
    models: [model ?? defaultModel],
    digest: bytes => module().sha256(bytes),
    backend: {
      name: 'EXPO',
      available() {
        if (getModule()?.supported() !== true) return false
        return enabled() || { reason: 'permission_denied', message: '尚未同意原生 MediaPipe 的使用指标说明。' }
      },
      async open(bytes, signal) {
        const native = module()
        if (signal.aborted) throw new Error('已取消。')
        const handle = await native.open(bytes, maxResults)
        return {
          classify(image) {
            if (!enabled()) throw new Error('使用指标授权已撤销。')
            if (!(image instanceof Uint8Array) || !image.length || image.length > 16 * 1024 * 1024)
              throw new Error('图像字节无效或过大。')
            return native.classify(handle, image)
          },
          close: () => native.close(handle),
        }
      },
    },
  })
}
