import { capabilityFailure, type Reason, type Result } from '../../platform/capability.ts'

export type Clip = {
  /** 浏览器对象 URL 或微信临时路径，仅限当前会话。不要记入日志。 */
  uri: string
  /** 用完即释放浏览器对象 URL；微信临时文件由平台回收。可重复调用。 */
  release(): void
}
export type RecordOptions = { maxDurationMs?: number; onStart?: () => void; signal?: AbortSignal }
export type Operation<T> = {
  result: Promise<Result<T>>; stop(): void; cancel(): void
  pause?(): Result<void> | Promise<Result<void>>
  resume?(): Result<void> | Promise<Result<void>>
  level?(): Result<number>
}
export type AudioController = ReturnType<typeof createAudio>
/** 相对电平 0～1；不是未经校准的声压级。 */
export function relativeDbLevel(db: number) { return Math.max(0, Math.min(1, (db + 60) / 60)) }
export interface AudioDriver {
  platform: string
  record(duration: number, onStart: () => void): Operation<Clip>
  play(uri: string): Operation<void>
  onHide?(cancel: () => void): () => void
}
export function unsupportedAudio(platform: string): AudioDriver {
  const unavailable = <T>(name: string): Operation<T> =>
    ({ result: Promise.resolve(fail<T>(name, platform, 'unsupported')), stop() {}, cancel() {} })
  return { platform, record: () => unavailable('audio.record'), play: () => unavailable('audio.play') }
}
const messages: Record<Reason, string> = {
  unsupported: '当前环境不支持这项媒体操作。',
  permission_denied: '未获得权限，请在直接点击后按系统提示操作。',
  unavailable: '媒体资源当前不可用，请检查设备或稍后重试。',
  execution_failed: '媒体操作失败，请检查资源或重试。',
  cancelled: '操作已取消。',
}
export function fail<T>(name: string, platform: string, reason: Reason, message = messages[reason]): Result<T> {
  return capabilityFailure(name, platform, reason, message)
}
/** 平台错误只在此分类；不输出原文、URL、文件路径或设备信息。 */
export function mediaReason(error: unknown): Reason {
  const e = error && typeof error === 'object' ? error as {name?: string; errMsg?: string; errCode?: number} : {}
  const text = String(e.name ?? '') + ' ' + String(e.errMsg ?? '')
  if (/abort|cancel/i.test(text)) return 'cancelled'
  if (/notallowed|securityerror|permission|auth.*(?:deny|denied|forbid)|user.*deny/i.test(text)) return 'permission_denied'
  if (/notsupported|not supported/i.test(text)) return 'unsupported'
  if (/notfound|notreadable|no device|not available|busy|overconstrained/i.test(text)) return 'unavailable'
  return 'execution_failed'
}
/** 终态只消费一次，先清理资源再交还结果。 */
export function session<T>(name: string, platform: string, release: () => void) {
  let resolve!: (value: Result<T>) => void
  const result = new Promise<Result<T>>(r => { resolve = r })
  let closed = false
  function finish(value: Result<T>) {
    if (closed) return
    closed = true
    try { release() } catch { /* 宿主已关闭也必须结算；不记录原生错误。 */ }
    resolve(value)
  }
  return { result, get closed() { return closed },
    success: (value: T) => finish({ ok: true, value }),
    failure: (reason: Reason) => { if (!closed) finish(fail(name, platform, reason)) } }
}
/** 不在导入、构造或挂载时触发播放或麦克风。播放/录音分别独占本 SDK 的一个会话。 */
export function createAudio(driver: AudioDriver) {
  let capture: Operation<Clip> | undefined, player: Operation<void> | undefined
  async function watch<T>(operation: Operation<T>, done: () => void): Promise<Result<T>> {
    let off: (() => void) | undefined
    try { off = driver.onHide?.(operation.cancel); return await operation.result }
    catch (e) { operation.cancel(); throw e }
    finally { try { off?.() } finally { done() } }
  }
  async function control(action: 'pause' | 'resume'): Promise<Result<void>> {
    if (!capture) return fail('audio.' + action, driver.platform, 'unavailable', '没有正在录制的音频。')
    const fn = capture[action]
    if (!fn) return fail('audio.' + action, driver.platform, 'unsupported')
    try { return await fn() } catch (error) { return fail('audio.' + action, driver.platform, mediaReason(error)) }
  }
  return {
    /** 在按钮事件调用。Promise 在停止/限时结束后返回临时音频，不在启动时伪造成功。 */
    async record(options: RecordOptions = {}): Promise<Result<Clip>> {
      if (options.signal?.aborted) return fail('audio.record', driver.platform, 'cancelled')
      if (capture) return fail('audio.record', driver.platform, 'unavailable', '已有录音请求，请先停止或取消。')
      const duration = options.maxDurationMs ?? 60000
      if (!Number.isInteger(duration) || duration < 1 || duration > 600000)
        return fail('audio.record', driver.platform, 'unavailable', '录音时长应为 1～600000 毫秒。')
      try {
        const op = driver.record(duration, options.onStart ?? (() => {}))
        capture = op
        const abort = () => op.cancel()
        options.signal?.addEventListener('abort', abort, {once:true})
        if (options.signal?.aborted) abort()
        try { return await watch(op, () => { if (capture === op) capture = undefined }) }
        finally { options.signal?.removeEventListener('abort', abort) }
      } catch (e) { capture?.cancel(); capture = undefined; return fail('audio.record', driver.platform, mediaReason(e)) }
    },
    /** 已开始则保留本段；仍在等待权限则取消，迟到的流不会继续录音。 */
    stopRecording() { capture?.stop() },
    /** 丢弃本次录音，不产生可播放地址。 */
    cancelRecording() { capture?.cancel() },
    /** 暂停/继续由真实录音宿主确认，禁止重新分段冒充。 */
    pauseRecording() { return control('pause') },
    resumeRecording() { return control('resume') },
    /** 只读取当前录音会话的相对电平，不额外打开麦克风。 */
    getVolumeLevel(): Result<number> {
      if (!capture) return fail('audio.getVolumeLevel', driver.platform, 'unavailable', '没有正在录制的音频。')
      if (!capture.level) return fail('audio.getVolumeLevel', driver.platform, 'unsupported', '当前宿主不提供实时音量。')
      try { return capture.level() } catch (error) { return fail('audio.getVolumeLevel', driver.platform, mediaReason(error)) }
    },
    /** 在用户点击后播放。自然播放完毕才成功；主动停止返回 cancelled。 */
    async play(uri: string): Promise<Result<void>> {
      if (!uri?.trim() || player) return fail('audio.play', driver.platform, 'unavailable',
        player ? '已有音频在播放，请先停止。' : '请提供可播放的音频。')
      try {
        const op = driver.play(uri); player = op
        return await watch(op, () => { if (player === op) player = undefined })
      } catch (e) { player?.cancel(); player = undefined; return fail('audio.play', driver.platform, mediaReason(e)) }
    },
    stopPlayback() { player?.cancel() },
  }
}
