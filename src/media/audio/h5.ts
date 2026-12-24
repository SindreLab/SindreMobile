import { fail, relativeDbLevel, mediaReason, session, type AudioDriver, type Clip } from './session.ts'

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
    let meter: AudioContext | undefined, analyser: AnalyserNode | undefined, source: MediaStreamAudioSourceNode | undefined
    let pendingControl: ((ok: boolean) => void) | undefined
    let controlTimer: ReturnType<typeof setTimeout> | undefined
    let remaining = duration, startedAt = 0
    const armLimit = () => { startedAt = Date.now(); timer = setTimeout(stop, remaining) }
    const settleControl = (ok: boolean) => { clearTimeout(controlTimer); const resolve = pendingControl; pendingControl = undefined; resolve?.(ok) }
    function transition(mode: 'pause' | 'resume') {
      const name = 'audio.' + mode
      if (job.closed || watchdog || pendingControl || recorder?.state !== (mode === 'pause' ? 'recording' : 'paused'))
        return Promise.resolve(fail<void>(name, 'H5', 'unavailable'))
      return new Promise<import('../../platform/capability.ts').Result<void>>(resolve => {
        pendingControl = ok => resolve(ok ? {ok:true,value:undefined} : fail<void>(name,'H5','execution_failed'))
        controlTimer = setTimeout(() => { settleControl(false); cancel() }, 3000)
        try { recorder![mode]() } catch { settleControl(false) }
      })
    }
    const job = session<Clip>('audio.record', 'H5', () => {
      clearTimeout(timer); clearTimeout(watchdog); settleControl(false)
      try { source?.disconnect(); analyser?.disconnect(); void meter?.close().catch(() => {}) } catch { /* 录音资源照常释放 */ }
      try {
        if (recorder) {
          recorder.ondataavailable = null; recorder.onstop = null; recorder.onstart = null; recorder.onerror = null; recorder.onpause = null; recorder.onresume = null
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
      // 利用当前用户手势创建分析器；失败不影响录音，也不伪造电平。
      try { if (typeof AudioContext === 'function') { meter = new AudioContext(); void meter.resume().catch(() => {}) } } catch { meter = undefined }
      void navigator.mediaDevices.getUserMedia({ audio: true, video: false }).then(s => {
        if (job.closed) { s.getTracks().forEach(t => t.stop()); return }
        stream = s
        if (!s.getAudioTracks().length) { job.failure('unavailable'); return }
        if (meter) try { source = meter.createMediaStreamSource(s); analyser = meter.createAnalyser(); analyser.fftSize = 512; source.connect(analyser) } catch { analyser = undefined }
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
        recorder.onpause = () => { clearTimeout(timer); remaining = Math.max(0, remaining - (Date.now() - startedAt)); settleControl(true) }
        recorder.onresume = () => { armLimit(); settleControl(true) }
        recorder.start(); armLimit()
      }).catch(e => job.failure(mediaReason(e)))
    }
    return { result: job.result, stop, cancel, pause: () => transition('pause'), resume: () => transition('resume'),
      level() {
        if (recorder?.state !== 'recording') return fail<number>('audio.getVolumeLevel','H5','unavailable')
        if (!analyser || meter?.state !== 'running') return fail<number>('audio.getVolumeLevel','H5','unsupported')
        const data = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(data)
        const rms = Math.sqrt(data.reduce((sum, v) => sum + v*v, 0) / data.length)
        return {ok:true,value:relativeDbLevel(20*Math.log10(Math.max(rms,1e-6)))}
      },
    }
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
