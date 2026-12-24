import type { Reason } from '../../platform/capability.ts'
import { createAudio, fail, relativeDbLevel, mediaReason, session, type AudioDriver, type Clip } from '../audio/session.ts'

type Subscription = { remove(): void }
export type ExpoMediaAppState = {
  readonly currentState: string | null | undefined
  addEventListener(event: 'change', listener: (state: string) => void): Subscription
}
type Permission = { granted: boolean; canAskAgain?: boolean }
type EndOfRecording = { isFinished: boolean; hasError: boolean; url: string | null; mediaServicesDidReset?: boolean }
type Playback = { isLoaded: boolean; didJustFinish: boolean; error: string | null; mediaServicesDidReset?: boolean }
type ExpoRecorder = {
  readonly uri: string | null
  readonly isRecording: boolean
  prepareToRecordAsync(): Promise<void>
  record(options?: { forDuration: number }): void
  pause?(): void
  getStatus?(): { durationMillis: number; isRecording:boolean; metering?:number }
  stop(): Promise<void>
  addListener(event: 'recordingStatusUpdate', listener: (status: EndOfRecording) => void): Subscription
  release(): void
}
type ExpoAudioPlayer = {
  play(): void
  addListener(event: 'playbackStatusUpdate', listener: (status: Playback) => void): Subscription
  release(): void
}
type Preset = { ios?: object; android?: object }
type ExpoAudio<P extends Preset> = {
  AudioModule: { AudioRecorder: new (options: P) => ExpoRecorder }
  RecordingPresets: { HIGH_QUALITY: P }
  getRecordingPermissionsAsync(): Promise<Permission>
  requestRecordingPermissionsAsync(): Promise<Permission>
  setAudioModeAsync(mode: { allowsRecording: boolean; allowsBackgroundRecording: false; shouldPlayInBackground: false }): Promise<void>
  createAudioPlayer(uri: string, options: { allowsExternalPlayback: false }): ExpoAudioPlayer
}
type ExpoAudioHost = {
  /** React Native 的 Platform.OS；仅 Android / iOS 使用原生适配。 */
  platform: string
  appState: ExpoMediaAppState
  /** 通过 Expo FileSystem 的 Paths.cache 和 File 注入。只验证/删除此适配器刚生成的缓存，不读取录音正文。 */
  cacheUri(): string
  file(uri: string): { readonly size: number | null; delete(): void }
}

const terminalGraceMs = 3000
function ignore(action: () => void) { try { action() } catch { /* app / 原生对象可能已关闭 */ } }
function nativeReason(error: unknown): Reason {
  if (typeof error === 'object' && error && 'code' in error &&
      /PERMISSION|MISSING.*MICROPHONE.*USAGE/i.test(String(error.code))) return 'permission_denied'
  return mediaReason(error)
}

/** Expo 宿主绑定一次即可使用 audio API。不会安装 Expo 依赖，也不会在导入/构造时打开设备。 */
export function createExpoAudio<P extends Preset>(sdk: ExpoAudio<P>, host: ExpoAudioHost) {
  const platform = host.platform === 'ios' ? 'IOS' : host.platform === 'android' ? 'ANDROID' : 'UNKNOWN'
  const active = () => host.appState.currentState === 'active'
  let inUse = false
  const setCaptureMode = (allowsRecording: boolean) =>
    sdk.setAudioModeAsync({ allowsRecording, allowsBackgroundRecording: false, shouldPlayInBackground: false })
  function ownedFile(uri: string | null) {
    if (!uri?.startsWith('file:///')) return
    const directory = host.cacheUri().replace(/\/+$/, '') + (platform === 'IOS' ? '/ExpoAudio/' : '/Audio/')
    if (uri.startsWith(directory) && /^recording-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.m4a$/i.test(uri.slice(directory.length)))
      return host.file(uri)
  }
  function unavailable<T>(name: string, why: Reason) {
    const job = session<T>(name, platform, () => {})
    job.failure(why)
    return { result: job.result, stop() {}, cancel() {} }
  }

  const driver: AudioDriver = {
    platform,
    record(duration, notifyStart) {
      if (platform === 'UNKNOWN') return unavailable<Clip>('audio.record', 'unsupported')
      if (inUse || !active()) return unavailable<Clip>('audio.record', 'unavailable')
      inUse = true
      let native: ExpoRecorder | undefined, status: Subscription | undefined, visibility: Subscription | undefined
      let stopPending: Promise<void> | undefined, watchdog: ReturnType<typeof setTimeout> | undefined
      let paused = false
      let wasStarted = false, finished = false, modeChanged = false, prompting = false
      let resume: ((foreground: boolean) => void) | undefined
      const result = session<Clip>('audio.record', platform, () => {})
      const terminal = session<string>('audio.record', platform, () => {
        clearTimeout(watchdog); resume?.(false); ignore(() => visibility?.remove())
      })
      function cancel() {
        terminal.failure('cancelled')
        // 授权或准备可能仍在等待原生回调。UI 可以先结束，资源锁要等该回调清理。
        if (!wasStarted) result.failure('cancelled')
      }
      function stopNative() {
        if (!stopPending && native && wasStarted && !finished) {
          stopPending = Promise.resolve().then(() => native!.stop())
          void stopPending.catch(e => terminal.failure(nativeReason(e)))
        }
      }
      function keepAudio() {
        if (!wasStarted) { cancel(); return }
        if (terminal.closed || stopPending) return
        clearTimeout(watchdog)
        // Expo Android 的 stop Promise 即使编码器失败也能兑现，必须等最终事件。
        watchdog = setTimeout(() => terminal.failure('execution_failed'), terminalGraceMs)
        stopNative()
      }

      async function run() {
        try {
          visibility = host.appState.addEventListener('change', next => {
            if (next === 'active') resume?.(true)
            else if (!(prompting && next === 'inactive')) cancel()
          })
          let permission = await sdk.getRecordingPermissionsAsync()
          if (terminal.closed) return
          if (!permission.granted && permission.canAskAgain !== false) {
            prompting = true
            permission = await sdk.requestRecordingPermissionsAsync()
          }
          if (terminal.closed) return
          if (!permission.granted) { terminal.failure('permission_denied'); return }
          // iOS 权限弹窗可能先回传“允许”，再恢复 active。绝不在 inactive 或后台开始录音。
          if (prompting && !active() && host.appState.currentState === 'inactive') {
            const foreground = await new Promise<boolean>(resolve => {
              resume = resolve
              watchdog = setTimeout(() => resolve(false), terminalGraceMs)
            })
            resume = undefined; clearTimeout(watchdog)
            if (!foreground) { terminal.failure('cancelled'); return }
          }
          if (terminal.closed || !active()) { terminal.failure('cancelled'); return }
          prompting = false; modeChanged = true
          await setCaptureMode(true)
          if (terminal.closed || !active()) { terminal.failure('cancelled'); return }
          const preset = sdk.RecordingPresets.HIGH_QUALITY
          native = new sdk.AudioModule.AudioRecorder({ ...preset, ...(platform === 'IOS' ? preset.ios : preset.android),
            directory: 'cache', numberOfChannels: 1, isMeteringEnabled: true })
          status = native.addListener('recordingStatusUpdate', event => {
            if (event.mediaServicesDidReset) { cancel(); return }
            if (!event.isFinished) return
            finished = true
            if (terminal.closed) return
            try {
              if (!wasStarted || event.hasError || !event.url || event.url !== native?.uri ||
                  !(Number(ownedFile(event.url)?.size) > 0)) terminal.failure('execution_failed')
              else terminal.success(event.url)
            } catch { terminal.failure('execution_failed') }
          })
          await native.prepareToRecordAsync()
          if (terminal.closed || !active()) { terminal.failure('cancelled'); return }
          native.record({ forDuration: duration / 1000 })
          if (!native.isRecording) { terminal.failure('execution_failed'); return }
          wasStarted = true
          // 正常限时由原生保证；此时钟只处理宿主未发终态的异常。
          watchdog = setTimeout(() => terminal.failure('execution_failed'), duration + terminalGraceMs)
          try { notifyStart() } catch { terminal.failure('execution_failed') }
        } catch (e) { terminal.failure(nativeReason(e)) }
        finally {
          const value = await terminal.result
          if (!value.ok) stopNative()
          if (stopPending) {
            let timeout: ReturnType<typeof setTimeout> | undefined
            try { await Promise.race([stopPending.catch(() => {}), new Promise<void>(resolve => {
              timeout = setTimeout(resolve, terminalGraceMs)
            })]) } finally { clearTimeout(timeout) }
          }
          let generated: string | null = null
          ignore(() => { generated = native?.uri ?? null }); ignore(() => status?.remove()); ignore(() => native?.release())
          if (modeChanged) {
            try { await setCaptureMode(false) }
            catch { /* 原生服务可能已重启；仍要释放临时文件/结算。 */ }
          }
          inUse = false
          if (value.ok) {
            let uri: string | null = value.value
            result.success({ uri, release() {
              const path = uri; uri = null; ignore(() => ownedFile(path)?.delete())
            } })
          } else { ignore(() => ownedFile(generated)?.delete()); result.failure(value.reason) }
        }
      }
      void run()
      function transition(action:'pause'|'resume') {
        const name='audio.'+action
        if (!wasStarted || !native || terminal.closed || stopPending || !active() || paused !== (action==='resume'))
          return fail<void>(name,platform,'unavailable')
        if (!native.pause || !native.getStatus) return fail<void>(name,platform,'unsupported')
        try {
          if (action==='pause') native.pause()
          else native.record()
          const state=native.getStatus()
          if (state.isRecording !== (action==='resume')) { cancel();return fail<void>(name,platform,'execution_failed') }
          paused=action==='pause'
          clearTimeout(watchdog)
          if (!paused) watchdog=setTimeout(()=>terminal.failure('execution_failed'), Math.max(0,duration-state.durationMillis)+terminalGraceMs)
          return {ok:true as const,value:undefined}
        } catch(e) { cancel();return fail<void>(name,platform,nativeReason(e)) }
      }
      return { result: result.result, stop: keepAudio, cancel,pause:()=>transition('pause'),resume:()=>transition('resume'),
        level() {
          if (!wasStarted || paused || terminal.closed || !native?.isRecording) return fail<number>('audio.getVolumeLevel',platform,'unavailable')
          const db=native.getStatus?.().metering
          if (typeof db!=='number' || !Number.isFinite(db)) return fail<number>('audio.getVolumeLevel',platform,'unsupported')
          return {ok:true as const,value:relativeDbLevel(db)}
        },
      }
    },
    play(uri) {
      if (platform === 'UNKNOWN') return unavailable<void>('audio.play', 'unsupported')
      if (inUse || !active()) return unavailable<void>('audio.play', 'unavailable')
      inUse = true
      let player: ExpoAudioPlayer | undefined, playback: Subscription | undefined, visibility: Subscription | undefined
      let timeout: ReturnType<typeof setTimeout> | undefined
      const done = session<void>('audio.play', platform, () => {
        clearTimeout(timeout); ignore(() => playback?.remove()); ignore(() => visibility?.remove()); ignore(() => player?.release())
        inUse = false
      })
      const cancel = () => done.failure('cancelled')
      try {
        visibility = host.appState.addEventListener('change', state => { if (state !== 'active') cancel() })
        player = sdk.createAudioPlayer(uri, { allowsExternalPlayback: false })
        timeout = setTimeout(() => done.failure('unavailable'), 15_000)
        playback = player.addListener('playbackStatusUpdate', state => {
          if (state.mediaServicesDidReset) cancel()
          else if (state.error) done.failure('execution_failed')
          else if (state.didJustFinish) done.success(undefined)
          else if (state.isLoaded) clearTimeout(timeout)
        })
        player.play()
      } catch (e) { done.failure(nativeReason(e)) }
      return { result: done.result, stop: cancel, cancel }
    },
  }
  return createAudio(driver)
}
