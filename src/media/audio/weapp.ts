import type Taro from '@tarojs/taro'
import { mediaReason, session, type AudioDriver, type Clip } from './session.ts'

type Host = Pick<typeof Taro, 'getRecorderManager' | 'createInnerAudioContext' | 'onAppHide' | 'offAppHide'>
type Events = { started(): void; ended(info: {tempFilePath: string; fileSize: number}): void; error(e: unknown): void; cancel(): void }

/** 微信 RecorderManager 是单例且没有通用 offStart/offStop。只注册一组监听，再路由到正在运行的会话。 */
export function wechatAudio(host: Host): AudioDriver {
  let manager: ReturnType<Host['getRecorderManager']> | undefined, active: Events | undefined
  function recorder() {
    if (!manager) {
      const m = host.getRecorderManager()
      m.onStart(() => active?.started())
      m.onStop(info => active?.ended(info))
      m.onError(err => active?.error(err))
      m.onInterruptionBegin?.(() => active?.cancel())
      manager = m
    }
    return manager
  }
  return {
    platform: 'WEAPP',
    onHide(cancel) {
      if (typeof host.onAppHide !== 'function' || typeof host.offAppHide !== 'function') return () => {}
      host.onAppHide(cancel)
      return () => host.offAppHide(cancel)
    },
    record(duration, onStart) {
      const job = session<Clip>('audio.record', 'WEAPP', () => {})
      let started = false, stopping = false
      let owner: Events | undefined
      function stopNative() {
        if (!owner || active !== owner || !started || stopping) return
        stopping = true
        try { manager!.stop() } catch (e) { job.failure(mediaReason(e)) }
      }
      function cancel() {
        job.failure('cancelled')
        // 尚在授权时不提前让出原生单例；若 onStart 迟到就立刻停止。
        stopNative()
      }
      if (active) job.failure('unavailable')
      else if (typeof host.getRecorderManager !== 'function') job.failure('unsupported')
      else try {
        const m = recorder()
        owner = {
          started() {
            started = true
            if (job.closed) { stopNative(); return }
            try { onStart() } catch { job.failure('execution_failed'); stopNative() }
          },
          ended(info) {
            active = undefined
            if (!job.closed) {
              if (!started || !info.tempFilePath || !(info.fileSize > 0)) job.failure('execution_failed')
              else job.success({ uri: info.tempFilePath, release() { /* 微信负责回收临时文件 */ } })
            }
          },
          error(e) { active = undefined; job.failure(mediaReason(e)) },
          cancel,
        }
        active = owner
        m.start({ duration, format: 'mp3', numberOfChannels: 1 })
      } catch (e) { if (active === owner) active = undefined; job.failure(mediaReason(e)) }
      return { result: job.result, stop: () => started ? stopNative() : cancel(), cancel }
    },
    play(uri) {
      let ctx: ReturnType<Host['createInnerAudioContext']> | undefined
      const job = session<void>('audio.play', 'WEAPP', () => { ctx?.destroy() })
      if (typeof host.createInnerAudioContext !== 'function') job.failure('unsupported')
      else try {
        ctx = host.createInnerAudioContext()
        ctx.onEnded(() => job.success(undefined))
        ctx.onError(e => job.failure(mediaReason(e)))
        ctx.onStop(() => job.failure('cancelled'))
        ctx.src = uri; ctx.play()
      } catch (e) { job.failure(mediaReason(e)) }
      const cancel = () => job.failure('cancelled')
      return { result: job.result, stop: cancel, cancel }
    },
  }
}
