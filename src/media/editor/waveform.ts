import { capabilityFailure, type Result } from '../../platform/capability.ts'

/** 所有通道参与，不会因反相声道相消。单位是线性 PCM 振幅（不是 dB）。 */
export function waveform(channels: readonly ArrayLike<number>[], bins = 128): Result<{ min: Float32Array; max: Float32Array; rms: Float32Array }> {
  const n = channels[0]?.length ?? 0
  const fail = () => capabilityFailure<never>('media.waveform','PCM','unavailable','需要等长的有限 PCM 声道及 1 至 4096 个采样柱。')
  if (!Number.isSafeInteger(n) || n < 1 || !Number.isSafeInteger(bins) || bins < 1 || bins > 4096 || channels.length > 32 || channels.some(c => c.length !== n)) return fail()
  const length = Math.min(bins,n), min = new Float32Array(length), max = new Float32Array(length), rms = new Float32Array(length)
  for (let i=0; i<length; i++) {
    const start=Math.floor(i*n/length), end=Math.floor((i+1)*n/length)
    let low=Infinity, high=-Infinity, sum=0
    for (const c of channels) for (let j=start;j<end;j++) {
      const v=c[j]; if (!Number.isFinite(v) || Math.abs(v)>3.4028234e38) return fail()
      low=Math.min(low,v); high=Math.max(high,v); sum+=v*v
    }
    min[i]=low; max[i]=high; rms[i]=Math.sqrt(sum/((end-start)*channels.length))
  }
  return {ok:true,value:{min,max,rms}}
}
/** 从选定文件的字节分析波形；传入微信官方 WebAudioContext 等兼容的解码器时不接管其生命周期。 */
export async function readWaveform(bytes: ArrayBuffer, options: {bins?:number; decoder?:{decodeAudioData(bytes:ArrayBuffer):Promise<AudioBuffer>}; signal?:AbortSignal} = {}): Promise<ReturnType<typeof waveform>> {
  let owned: AudioContext | undefined
  const fail = (reason:'cancelled'|'unavailable'|'unsupported'|'execution_failed', message:string) => capabilityFailure<never>('media.readWaveform','audio',reason,message)
  try {
    if (options.signal?.aborted) return fail('cancelled','已取消波形分析。')
    if (!bytes.byteLength || bytes.byteLength > 64*1024*1024) return fail('unavailable','请提供不超过 64 MiB 的音频数据。')
    const decoder=options.decoder ?? (typeof AudioContext==='function' ? (owned=new AudioContext()) : undefined)
    if (!decoder) return fail('unsupported','没有可用的文件解码器，可从 PCM 数据直接计算波形。')
    const a=await decoder.decodeAudioData(bytes.slice(0))
    if (options.signal?.aborted) return fail('cancelled','已取消波形分析。')
    return waveform(Array.from({length:a.numberOfChannels},(_,i)=>a.getChannelData(i)),options.bins)
  } catch { return fail('execution_failed','无法解码所选音频。') }
  finally { if (owned) try { await owned.close() } catch { /* 已关闭。 */ } }
}
