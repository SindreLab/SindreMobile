import { capabilityFailure, type Result, type Reason } from '../../platform/capability.ts'

export type MediaSource = Blob | string
export type Quality = 'low' | 'medium' | 'high'
export type MediaFile = { uri: string; blob?: Blob; release(): Promise<void> }
export type VideoFrame = { kind: 'image'; file: MediaFile; width: number; height: number; actualTimeMs?: number }
  | { kind: 'rgba'; data: Uint8Array; width: number; height: number }
export type Crop = { x: number; y: number; width: number; height: number }
export type Edit = { range?: { startMs: number; endMs: number }; crop?: Crop; quality?: Quality; mute?: boolean }
export type Task = { signal?: AbortSignal; onProgress?: (fraction: number) => void }
export type Driver = {
  platform: string
  edit?: (src: MediaSource, edit: Edit, task: Task) => Promise<MediaFile>
  frame?: (src: MediaSource, atMs: number, task: Task) => Promise<VideoFrame>
  interactive?: (src: MediaSource, task: Task) => Promise<MediaFile>
}
export class MediaError extends Error {
  readonly reason: Reason
  constructor(reason: Reason, message: string) { super(message); this.reason=reason }
}
export function check(signal?: AbortSignal) {
  if (signal?.aborted) throw new MediaError('cancelled', '已取消媒体操作。')
}
export function localUri(src: MediaSource, wechat = false): string {
  if (typeof src === 'string' && src.length > 0 && src.length <= 8192 && !/[\0\r\n]/.test(src)
    && (/^(?:file|content|ph|assets-library|wxfile):\/\//i.test(src) || (/^\/(?!\/)/.test(src))
      || (wechat && /^https?:\/\/(?:tmp|usr)\//i.test(src)))) return src
  throw new MediaError('unavailable', '请使用用户选择的本地媒体文件，不接受远程地址。')
}
export function outputFile(uri: string, clean?: () => void | Promise<unknown>, blob?: Blob): MediaFile {
  if (!uri) throw new MediaError('execution_failed', '平台未生成有效的输出文件。')
  let pending: Promise<void> | undefined
  return { uri, ...(blob && { blob }), release() {
    return pending ??= Promise.resolve().then(clean).then(() => undefined).catch(error => { pending = undefined; throw error })
  } }
}
export function progress(fn?: Task['onProgress']) {
  let last = -1
  return (n: number) => { if (Number.isFinite(n) && n >= 0 && n <= 1 && n > last) {
    last = n; try { fn?.(n) } catch { /* UI 回调不得中断导出。 */ }
  } }
}
function invalid() { throw new MediaError('unavailable', '媒体参数无效，请检查毫秒区间与原图像素裁剪范围。') }
function validEdit(e: Edit) {
  if (!e || (!e.range && !e.crop && !e.quality && e.mute !== true)) invalid()
  if (e.range && (!Number.isSafeInteger(e.range.startMs) || !Number.isSafeInteger(e.range.endMs) || e.range.startMs < 0 || e.range.endMs <= e.range.startMs)) invalid()
  if (e.crop && (!(Object.values(e.crop).every(Number.isSafeInteger)) || ![e.crop.x,e.crop.y,e.crop.width,e.crop.height].every(Number.isSafeInteger)
    || e.crop.x < 0 || e.crop.y < 0 || e.crop.width < 1 || e.crop.height < 1)) invalid()
  if (e.quality !== undefined && !['low','medium','high'].includes(e.quality)) invalid()
  if (e.mute !== undefined && typeof e.mute !== 'boolean') invalid()
}
/** 返回统一媒体编辑器。普通业务使用 video；需要私有宿主时可以绑定自己的驱动。 */
export function createVideoEditor(getDriver: () => Driver) {
  async function run<T>(name: string, task: Task, action: (d: Driver) => Promise<T>): Promise<Result<T>> {
    let p = 'unknown'
    try { check(task.signal); const d = getDriver(); p = d.platform; return {ok:true,value:await action(d)} }
    catch (error) {
      const e = task.signal?.aborted ? new MediaError('cancelled','已取消媒体操作。') : error
      return capabilityFailure('media.'+name,p,e instanceof MediaError ? e.reason : 'execution_failed',e instanceof MediaError ? e.message : '媒体处理失败，请检查格式、可用空间和编码器。')
    }
  }
  function unavailable(): never { throw new MediaError('unsupported','当前平台尚未接入此编辑能力。') }
  function edit(src: MediaSource, e: Edit, task: Task = {}) {
    return run('edit',task,d => { validEdit(e); return d.edit ? d.edit(src,{...e,range:e.range && {...e.range},crop:e.crop && {...e.crop}},task) : unavailable() })
  }
  return {
    edit, trim: (src: MediaSource, startMs: number, endMs: number, task?: Task) => edit(src,{range:{startMs,endMs}},task),
    crop: (src: MediaSource, rectangle: Crop, task?: Task) => edit(src,{crop:rectangle},task),
    compress: (src: MediaSource, quality: Quality='medium', task?: Task) => edit(src,{quality},task),
    frame: (src: MediaSource, atMs: number, task: Task = {}) => run('frame',task,d => {
      if (!Number.isSafeInteger(atMs) || atMs < 0) invalid()
      return d.frame ? d.frame(src,atMs,task) : unavailable()
    }),
    openEditor: (src: MediaSource, task: Task = {}) => run('interactive',task,d => d.interactive ? d.interactive(src,task) : unavailable()),
  }
}
