import { mediaReason, session, type AudioDriver, type Clip } from './session.ts'

/** Web 原生适配。沙箱或权限提示期间取消，晚到的 tracks 也必须逐一停止。 */
export const browserAudio: AudioDriver = {
  platform: 'H5',
  onHide(cancel) {
    if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
    const changed = () => { if (document.visibilityState === 'hidden') cancel() }
    window.addEventListener('pagehide', cancel)
    document.addEventListener('visibilitychange', changed)
    return () => { window.removeEventListener('pagehide', cancel); document.removeEventListener('visibilitychange', changed) }
  },
  record(duration, onStart) {
    let stream: MediaStream | undefined, recorder: MediaRecorder | undefined
    let timer: ReturnType<typeof setTimeout> | undefined, watchdog: ReturnType<typeof setTimeout> | undefined
    const chunks: Blob[] = []
    const job = session<Clip>('audio.record', 'H5', () => {
      clearTimeout(timer); clearTimeout(watchdog)
      try {
        if (recorder) {
          recorder.ondataavailable = null; recorder.onstop = null; recorder.onstart = null; recorder.onerror = null
          if (recorder.state !== 'inactive') recorder.stop()
        }
      } finally { stream?.getTracks().forEach(t => t.stop()); chunks.length = 0 }
    })
    const cancel = () => job.failure('cancelled')
    const stop = () => {
      if (job.closed || watchdog) return
      if (!recorder) { cancel(); return }
      try {
        if (recorder.state !== 'inactive') recorder.stop()
        watchdog = setTimeout(() => job.failure('execution_failed'), 3000)
      } catch (e) { job.failure(mediaReason(e)) }
    }
    if (typeof navigator === 'undefined' || typeof MediaRecorder !== 'function' || !navigator.mediaDevices?.getUserMedia)
      job.failure('unsupported')
    else if (navigator.userActivation?.isActive === false) job.failure('permission_denied')
    else {
      void navigator.mediaDevices.getUserMedia({ audio: true, video: false }).then(s => {
        if (job.closed) { s.getTracks().forEach(t => t.stop()); return }
        stream = s
        if (!s.getAudioTracks().length) { job.failure('unavailable'); return }
        recorder = new MediaRecorder(s)
        recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
        recorder.onerror = () => job.failure('execution_failed')
        recorder.onstop = () => {
          try {
            const blob = new Blob(chunks, { type: recorder!.mimeType || chunks[0]?.type || 'application/octet-stream' })
            if (!blob.size) { job.failure('execution_failed'); return }
            const uri = URL.createObjectURL(blob)
            let owned = true
            job.success({ uri, release() { if (owned) { owned = false; URL.revokeObjectURL(uri) } } })
          } catch (e) { job.failure(mediaReason(e)) }
        }
        recorder.onstart = () => { try { onStart() } catch { job.failure('execution_failed') } }
        recorder.start(); timer = setTimeout(stop, duration)
      }).catch(e => job.failure(mediaReason(e)))
    }
    return { result: job.result, stop, cancel }
  },
  play(uri) {
    let node: HTMLAudioElement | undefined
    const job = session<void>('audio.play', 'H5', () => {
      if (node) { node.onended = null; node.onerror = null; node.pause(); node.removeAttribute('src'); node.load() }
    })
    try {
      if (typeof Audio !== 'function') job.failure('unsupported')
      else {
        node = new Audio()
        node.onended = () => job.success(undefined)
        node.onerror = () => job.failure(node?.error?.code === 4 ? 'unsupported' : 'execution_failed')
        node.src = uri
        void node.play().catch(e => job.failure(mediaReason(e)))
      }
    } catch (e) { job.failure(mediaReason(e)) }
    const cancel = () => job.failure('cancelled')
    return { result: job.result, stop: cancel, cancel }
  },
}
