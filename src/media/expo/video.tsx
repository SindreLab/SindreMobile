import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from 'react'
import type { ExpoMediaAppState } from './audio.ts'

type Source = string | number
type Player = {
  status: string
  staysActiveInBackground: boolean
  allowsExternalPlayback: boolean
  pause(): void
  addListener(event: 'statusChange', listener: (state: { status: string }) => void): { remove(): void }
  addListener(event: 'playToEnd', listener: () => void): { remove(): void }
}
type Props = { src: Source; title?: string; aspectRatio?: number; onEnded?:()=>void;onError?:()=>void }
type PlaybackProps = Required<Pick<Props,'src'|'title'|'aspectRatio'>> & Pick<Props,'onEnded'|'onError'>
type ViewProps<P> = {
  player: P; accessible: boolean; accessibilityLabel: string; nativeControls: true;
  allowsPictureInPicture: false; allowsVideoFrameAnalysis: false; style: { width: '100%'; aspectRatio: number }
}

/** 复用 Expo 原生控件及 useVideoPlayer 的生命周期，不实现解码，不开启后台、画中画、投屏或识图。 */
export function createExpoVideoPlayer<P extends Player>({
  useVideoPlayer, VideoView, appState, renderMessage,
}: {
  useVideoPlayer(source: Source, configure: (player: P) => void): P
  VideoView: ComponentType<ViewProps<P>>
  appState: ExpoMediaAppState
  renderMessage(text: string): ReactNode
}) {
  function ClipView({ src, title, aspectRatio, fail, onEnded }: PlaybackProps & { fail(): void }) {
    const player = useVideoPlayer(src, p => { p.staysActiveInBackground = false; p.allowsExternalPlayback = false })
    useEffect(() => {
      const status = player.addListener('statusChange', event => { if (event.status === 'error') fail() })
      const visibility = appState.addEventListener('change', state => { if (state !== 'active') player.pause() })
      const ended=onEnded ? player.addListener('playToEnd',onEnded) : undefined
      if (player.status === 'error') fail()
      return () => { status.remove(); visibility.remove(); ended?.remove() }
    }, [player, fail,onEnded])
    return <VideoView player={player} accessible={false} accessibilityLabel={title} nativeControls
      allowsPictureInPicture={false} allowsVideoFrameAnalysis={false} style={{ width: '100%', aspectRatio }} />
  }
  function Mount(props: PlaybackProps) {
    const [failed, setFailed] = useState(false)
    const fail = useCallback(() => {setFailed(true);props.onError?.()}, [props.onError])
    if (failed) return renderMessage('无法播放此视频，请检查资源或编码。')
    return <ClipView {...props} fail={fail} />
  }
  return function VideoPlayer({ src, title = '视频预览', aspectRatio = 16 / 9,onEnded,onError }: Props) {
    if (typeof src === 'string' && !src.trim()) return renderMessage('没有可播放的视频。')
    return <Mount key={src} src={src} title={title} onEnded={onEnded} onError={onError}
      aspectRatio={Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 16 / 9} />
  }
}
