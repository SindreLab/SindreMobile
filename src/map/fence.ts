import { checkedPlace, getDistance, type Place } from './core.ts'
export type FencePoint = Readonly<Pick<Place, 'latitude' | 'longitude' | 'crs'>>
export type FenceState = 'unknown' | 'inside' | 'outside'
export type FenceFix = FencePoint & { accuracyMeters: number; time: number }
/** 前台业务围栏，不读设备位置、不自动上传。只在用户主动给出新位置时计算。
 * const fence=createFence(center,200); const change=fence.update(fix)
 */
export function createFence(
  center: FencePoint,
  radiusMeters: number,
  options: { hysteresisMeters?: number } = {},
) {
  const anchor = checkedPlace({ ...center, name: '围栏' }),
    band = options.hysteresisMeters ?? Math.min(radiusMeters / 10, 25)
  if (
    !Number.isFinite(radiusMeters) ||
    radiusMeters <= 0 ||
    radiusMeters > 1000000 ||
    !Number.isFinite(band) ||
    band < 0 ||
    band >= radiusMeters
  )
    throw Error('请提供有效的围栏半径和边界缓冲。')
  let state: FenceState = 'unknown',
    lastTime = -Infinity
  return {
    getState: (): FenceState => state,
    reset() {
      state = 'unknown'
      lastTime = -Infinity
    },
    update(fix: FenceFix): {
      state: FenceState
      change: 'enter' | 'leave' | null
      distanceMeters: number
      certain: boolean
    } {
      const p = checkedPlace({ ...fix, name: '前台位置' })
      if (
        typeof fix.accuracyMeters !== 'number' ||
        !Number.isFinite(fix.accuracyMeters) ||
        fix.accuracyMeters < 0 ||
        !Number.isFinite(fix.time) ||
        fix.time <= lastTime
      )
        throw Error('无有效精度或是不比上一次更新的定位。')
      const d = getDistance(anchor, p)
      lastTime = fix.time
      const next: FenceState =
        d + fix.accuracyMeters <= radiusMeters - band
          ? 'inside'
          : d - fix.accuracyMeters >= radiusMeters + band
            ? 'outside'
            : 'unknown'
      if (next === 'unknown') return { state, change: null, distanceMeters: d, certain: false }
      const prev = state
      state = next
      return {
        state,
        change: prev === 'unknown' || prev === next ? null : next === 'inside' ? 'enter' : 'leave',
        distanceMeters: d,
        certain: true,
      }
    },
  }
}
