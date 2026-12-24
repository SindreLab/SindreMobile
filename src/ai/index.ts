import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'

/** 一份不可变的模型版本。load 在首次显式调用时执行；注册及查询均不读文件、不联网。 */
export interface ModelAsset {
  id: string
  version: string
  license: string
  size: number
  sha256: string
  load: (signal: AbortSignal, onProgress?: (loaded:number,total:number)=>void) => Promise<Uint8Array>
}
export interface ClassHead {
  headIndex: number
  headName: string
  categories: { index: number; score: number; categoryName: string; displayName: string }[]
}
export interface Classifier<Input, Output = ClassHead[]> {
  classify(image: Input): Output | Promise<Output>
  close(): void | Promise<void>
}
export interface VisionBackend<Input, Output = ClassHead[]> {
  name: string
  /** 返回 false 表示平台不支持；缺少宿主配置时可返回可操作的提示。 */
  available(): boolean | { reason: 'unavailable' | 'permission_denied'; message: string }
  open(bytes: Uint8Array, signal: AbortSignal): Promise<Classifier<Input, Output>>
}
export type ModelState = 'idle' | 'loading' | 'ready' | 'failed'
type Slot<I,O> = { abort: AbortController; ready: Promise<Classifier<I,O>>; tail: Promise<void> }
type Entry<I,O> = { asset: ModelAsset; state: ModelState; slot?: Slot<I,O> }
class Failure extends Error {
  reason: Reason
  constructor(reason: Reason, publicMessage: string) { super(publicMessage); this.reason = reason }
}
function check(signal: AbortSignal) {
  if (signal.aborted) throw new Failure('cancelled', '模型已移除或缓存已清理。')
}
async function sha256(bytes: Uint8Array) {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Failure('unavailable', '当前宿主没有可用的模型完整性校验。')
  const hash = await subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('')
}

/** 在应用组合层创建一次，可注入原生后端。没有后端就明确降级，绝不自动改用云服务。 */
export function createAI<Input = unknown, Output = ClassHead[]>(options: {
  /** 诊断名称只允许调用方指定业务能力名，不包含用户输入。 */
  capability?: string
  backend?: VisionBackend<Input,Output>
  models?: readonly ModelAsset[]
  /** 仅供没有 Web Crypto 的原生宿主注入等价的 SHA-256 实现。 */
  digest?: (bytes: Uint8Array) => Promise<string>
} = {}) {
  const { backend, digest = sha256 } = options
  const entries = new Map<string, Entry<Input,Output>>()
  async function result<T>(op: () => T | Promise<T>): Promise<Result<T>> {
    try { return { ok: true, value: await op() } }
    catch (cause) {
      const known = cause instanceof Failure
      return capabilityFailure(options.capability ?? 'vision.classify', backend?.name ?? 'UNKNOWN',
        known ? cause.reason : 'execution_failed', known ? cause.message : '本地模型执行失败，请检查模型及运行环境。')
    }
  }
  function register(asset: ModelAsset) {
    if (!asset || !asset.id?.trim() || !asset.version?.trim() || !asset.license?.trim() ||
        !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
        !/^[\da-f]{64}$/i.test(asset.sha256) || typeof asset.load !== 'function')
      throw new TypeError('请提供模型 ID、版本、许可信息、字节数、SHA-256 及加载器。')
    if (entries.has(asset.id)) throw new TypeError('模型 ID 已存在，请先移除旧版本。')
    entries.set(asset.id, { asset: { ...asset, sha256: asset.sha256.toLowerCase() }, state: 'idle' })
  }
  for (const asset of options.models ?? []) register(asset)

  function getSlot(id?: string): Slot<Input,Output> {
    if (!backend) throw new Failure('unsupported', '当前平台未配置可用的本地图像分类后端。')
    const availability = backend.available()
    if (!availability) throw new Failure('unsupported', '当前平台未配置可用的本地图像分类后端。')
    if (typeof availability !== 'boolean') throw new Failure(availability.reason, availability.message)
    const entry = id === undefined ? entries.values().next().value : entries.get(id)
    if (!entry) throw new Failure('unavailable', '未注册所选模型。')
    if (entry.slot) return entry.slot
    const { asset } = entry
    const abort = new AbortController()
    entry.state = 'loading'
    // 先登记 slot，再启动异步操作，并发调用只开一个原生 / WASM 实例。
    const ready = Promise.resolve().then(async () => {
      check(abort.signal)
      const received = await asset.load(abort.signal)
      check(abort.signal)
      if (!(received instanceof Uint8Array) || received.byteLength !== asset.size)
        throw new Failure('execution_failed', '模型大小不匹配。')
      // 宿主若复用传入的缓冲区，校验和交给后端的仍是同一份独立数据。
      const bytes = Uint8Array.from(received)
      if ((await digest(bytes)).toLowerCase() !== asset.sha256)
        throw new Failure('execution_failed', '模型完整性校验失败。')
      check(abort.signal)
      const session = await backend.open(bytes, abort.signal)
      if (!abort.signal.aborted) entry.state = 'ready'
      return session
    }).catch(error => {
      if (!abort.signal.aborted) { entry.state = 'failed'; entry.slot = undefined }
      check(abort.signal)
      throw error
    })
    const slot = { ready, abort, tail: Promise.resolve() }
    entry.slot = slot
    return slot
  }

  async function release(entry: Entry<Input,Output>) {
    const slot = entry.slot
    entry.slot = undefined
    entry.state = 'idle'
    if (!slot) return
    slot.abort.abort()
    // 后端推理可能正在运行；只在队列排空后释放一次，绝不关闭使用中的模型。
    await slot.tail
    const session = await slot.ready.catch(() => undefined)
    if (session) await session.close()
  }
  const models = {
    register,
    getAll: () => [...entries.values()].map(({ asset, state }) =>
      ({ id: asset.id, version: asset.version, license: asset.license, size: asset.size, state })),
    preload: (id?: string) => result(async () => {
      const slot = getSlot(id)
      await slot.ready
      check(slot.abort.signal)
    }),
    clearCache: () => result(async () => { await Promise.all([...entries.values()].map(release)) }),
    remove: (id: string) => result(async () => {
      const entry = entries.get(id)
      if (!entry) return false
      entries.delete(id)
      await release(entry)
      return true
    }),
  }
  const vision = {
    /** 一次只处理调用方传入的图像；未预热时按需预热。不会申请相机或文件权限。 */
    classify: (image: Input, options: { model?: string } = {}) => result(async () => {
      if (image == null) throw new Failure('unavailable', '请显式提供图像。')
      const slot = getSlot(options.model)
      const run = slot.tail.then(async () => {
        const session = await slot.ready
        check(slot.abort.signal)
        const output = await session.classify(image)
        check(slot.abort.signal)
        return output
      })
      slot.tail = run.then(() => undefined, () => undefined)
      return run
    }),
  }
  return { vision, models }
}
