import { useState } from 'react'
import { Text, Video } from '@tarojs/components'

/** 显示带原生控制条的视频；不自动播放、录制或申请摄像头权限。 */
export function VideoPlayer({ src, title = '视频预览', poster, onEnded, onError }: { src: string; title?: string; poster?: string; onEnded?:()=>void;onError?:()=>void }) {
  const [failed, setFailed] = useState<string>()
  const env = process.env.TARO_ENV
  if (!src || src === failed || (env !== 'weapp' && env !== 'h5'))
    return <Text>{!src ? '没有可播放的视频。' : src === failed ? '无法播放此视频，请检查资源或编码。' : '当前环境不支持视频预览。'}</Text>
  if (env === 'h5') return <video key={src} src={src} poster={poster} aria-label={title}
    controls playsInline preload="metadata" style={{ width: '100%', display: 'block' }} onEnded={onEnded} onError={() => {setFailed(src);onError?.()}} />
  return <Video key={src} src={src} poster={poster} title={title} controls autoplay={false}
    style={{ width: '100%' }} onEnded={onEnded} onError={() => {setFailed(src);onError?.()}} />
}
