import { NativeIssue, optional } from '../../platform/wechat.ts'
import type { Result } from '../../platform/capability.ts'

export type ScreenRecordOptions = { maxSeconds?: number }
export type ScreenClip = {
  uri: string; mimeType: 'video/mp4'; bytes: number; durationMs: number
  /** 删除这次生成的临时文件；不操作其它文件。 */
  release(): Promise<Result<boolean>>
}

/** 只接受本库显式选装的系统录屏模块。不从返回的 URI 推断文件权限。 */
export interface ScreenRecordingHost {
  record(maxSeconds: number): Promise<{ id: string; uri: string; bytes: number; durationMs: number }>
  stopRecording(): Promise<boolean>
  release(id: string): Promise<boolean>
}

type Context = { platform: string; active(): boolean; recording?: ScreenRecordingHost }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
async function platformCall<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn() } catch (cause) {
    const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : ''
    if (code === 'ERR_SCREEN_DENIED') throw new NativeIssue('permission_denied', '未获通知权限或录屏授权；未继续录制。')
    if (code === 'ERR_SCREEN_CANCELLED') throw new NativeIssue('cancelled', '录屏已取消，没有交付此片段。')
    if (code === 'ERR_SCREEN_UNSUPPORTED') throw new NativeIssue('unsupported', '此设备没有可用的系统录屏或编码器。')
    if (code === 'ERR_SCREEN_UNAVAILABLE') throw new NativeIssue('unavailable', '请在前台打开录屏并保持系统通知可见；同一时间只能录制一段。')
    throw cause
  }
}

/** 同一个 screen 对象处理开始和主动停止；初始化只绑定驱动，不弹窗或启动服务。 */
export function captureControls(context: () => Context) {
  let current: ScreenRecordingHost | undefined
  return {
    /** 在用户“录屏”按钮中 await screen.record()。授权前不写文件；结束后才返回本地无声 MP4。 */
    record(options: ScreenRecordOptions = {}): Promise<Result<ScreenClip>> {
      const c = context()
      return optional('screen.record', c, async () => {
        const host = c.recording
        if (!host) throw new NativeIssue('unsupported', '当前平台或构建未接入系统录屏。')
        if (!c.active() || current) throw new NativeIssue('unavailable', '请回到应用前台，同一时间只能进行一次录屏。')
        const seconds = options.maxSeconds ?? 30
        if (!Number.isInteger(seconds) || seconds < 1 || seconds > 120)
          throw new NativeIssue('execution_failed', 'maxSeconds 必须是 1 至 120 的整数。')
        current = host
        try {
          const clip = await platformCall(() => host.record(seconds))
          if (!clip || !uuid.test(clip.id) || typeof clip.uri !== 'string' || !clip.uri.startsWith('file:///') ||
              !clip.uri.endsWith('/' + clip.id + '.mp4') || !Number.isSafeInteger(clip.bytes) || clip.bytes <= 0 ||
              !Number.isSafeInteger(clip.durationMs) || clip.durationMs <= 0) {
            if (clip && typeof clip.id === 'string' && uuid.test(clip.id)) {
              try { await host.release(clip.id) } catch { /* 无法立刻清理时，仍不交付损坏片段。 */ }
            }
            throw new NativeIssue('execution_failed', '系统没有返回可用的录制文件。')
          }
          return { uri: clip.uri, mimeType: 'video/mp4' as const, bytes: clip.bytes, durationMs: clip.durationMs,
            release: () => optional('screen.releaseRecording', c, () => platformCall(() => host.release(clip.id))) }
        } finally { if (current === host) current = undefined }
      })
    },
    /** 在可见的“停止”按钮中调用；没在录制时返回 false；授权中取消不会启动采集。 */
    stopRecording(): Promise<Result<boolean>> {
      const c = context()
      return optional('screen.stopRecording', c, async () => {
        const host = current ?? c.recording
        if (!host) throw new NativeIssue('unsupported', '当前构建未接入系统录屏。')
        return platformCall(() => host.stopRecording())
      })
    },
  }
}
