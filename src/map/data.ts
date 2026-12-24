/** 需数据的地图查询。由应用自己的已认证服务连接供应商，移动端不接触地图密钥。 */
export type MapPoint = Readonly<{ latitude: number; longitude: number; crs: 'GCJ02' }>
export type NamedPlace = MapPoint & Readonly<{ name: string }>
export type Trip = Readonly<{ distanceMeters: number; durationSeconds: number }>
export type MapQuery =
  | { task: 'geocode'; address: string; city?: string }
  | { task: 'reverse'; point: MapPoint }
  | { task: 'search'; keyword: string; city: string }
  | { task: 'nearby'; keyword: string; point: MapPoint; radiusMeters: number }
  | { task: 'route'; from: MapPoint; to: MapPoint; mode: 'walk' | 'car' }
export type MapReply = { places: NamedPlace[] } | { address: string } | { routes: Trip[] }
const label = (v: unknown, n: number): v is string =>
  typeof v === 'string' && !!v.trim() && v.length <= n && !/[\u0000-\u001f\u007f]/.test(v)
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
function text(v: unknown, n: number) {
  if (!label(v, n)) throw Error('请输入有效的地点、地址或城市名称。')
  return v.trim()
}
export function mapPoint(v: unknown): MapPoint {
  const o = record(v)
  if (
    o.crs !== 'GCJ02' ||
    typeof o.latitude !== 'number' ||
    !Number.isFinite(o.latitude) ||
    Math.abs(o.latitude) > 90 ||
    typeof o.longitude !== 'number' ||
    !Number.isFinite(o.longitude) ||
    Math.abs(o.longitude) > 180
  )
    throw Error('须提供已知 GCJ02 的有效坐标；不会转换或猜测坐标系。')
  return Object.freeze({ latitude: o.latitude, longitude: o.longitude, crs: 'GCJ02' })
}
/** 仅保留各操作必需字段，不会把身份、API 密钥、设备当前位置或额外参数转发给服务商。 */
export function mapQuery(input: unknown): MapQuery {
  const q = record(input)
  switch (q.task) {
    case 'geocode':
      return {
        task: 'geocode',
        address: text(q.address, 180),
        ...(q.city === undefined ? {} : { city: text(q.city, 60) }),
      }
    case 'reverse':
      return { task: 'reverse', point: mapPoint(q.point) }
    case 'search':
      return { task: 'search', keyword: text(q.keyword, 80), city: text(q.city, 60) }
    case 'nearby':
      if (
        typeof q.radiusMeters !== 'number' ||
        !Number.isSafeInteger(q.radiusMeters) ||
        q.radiusMeters < 1 ||
        q.radiusMeters > 50000
      )
        throw Error('周边半径须在 1–50000 米内。')
      return {
        task: 'nearby',
        keyword: text(q.keyword, 80),
        point: mapPoint(q.point),
        radiusMeters: q.radiusMeters,
      }
    case 'route':
      if (q.mode !== 'walk' && q.mode !== 'car') throw Error('数据服务当前支持步行或驾车路线。')
      return { task: 'route', from: mapPoint(q.from), to: mapPoint(q.to), mode: q.mode }
    default:
      throw Error('不支持的地图查询。')
  }
}
export function mapReply(q: MapQuery, raw: unknown): MapReply {
  const r = record(raw)
  if (q.task === 'reverse') return { address: text(r.address, 500) }
  if (q.task === 'route') {
    if (!Array.isArray(r.routes) || r.routes.length > 20) throw Error('服务未返回有效路线。')
    return {
      routes: r.routes.map((v) => {
        const o = record(v)
        if (
          typeof o.distanceMeters !== 'number' ||
          !Number.isFinite(o.distanceMeters) ||
          o.distanceMeters < 0 ||
          typeof o.durationSeconds !== 'number' ||
          !Number.isFinite(o.durationSeconds) ||
          o.durationSeconds < 0
        )
          throw Error('路线结果格式无效。')
        return { distanceMeters: o.distanceMeters, durationSeconds: o.durationSeconds }
      }),
    }
  }
  if (!Array.isArray(r.places) || r.places.length > 25) throw Error('服务未返回有效地点列表。')
  return { places: r.places.map((v) => ({ ...mapPoint(v), name: text(record(v).name, 500) })) }
}
/** 例：const service=createMapData(sendToMyServer); const places=await service.geocode('深圳北站','深圳')。 */
export function createMapData(send: (query: MapQuery, signal?: AbortSignal) => Promise<unknown>) {
  async function ask(q: MapQuery, signal?: AbortSignal) {
    if (signal?.aborted) throw Error('用户已取消。')
    const clean = mapQuery(q),
      response = await send(clean, signal)
    if (signal?.aborted) throw Error('用户已取消。')
    return mapReply(clean, response)
  }
  return {
    async geocode(address: string, city?: string, signal?: AbortSignal) {
      return ((await ask({ task: 'geocode', address, city }, signal)) as { places: NamedPlace[] })
        .places
    },
    async reverseGeocode(point: MapPoint, signal?: AbortSignal) {
      return ((await ask({ task: 'reverse', point }, signal)) as { address: string }).address
    },
    async searchPlaces(keyword: string, city: string, signal?: AbortSignal) {
      return ((await ask({ task: 'search', keyword, city }, signal)) as { places: NamedPlace[] })
        .places
    },
    async searchNearby(
      keyword: string,
      point: MapPoint,
      radiusMeters = 1000,
      signal?: AbortSignal,
    ) {
      return (
        (await ask({ task: 'nearby', keyword, point, radiusMeters }, signal)) as {
          places: NamedPlace[]
        }
      ).places
    },
    async getRoute(
      from: MapPoint,
      to: MapPoint,
      mode: 'walk' | 'car' = 'walk',
      signal?: AbortSignal,
    ) {
      return ((await ask({ task: 'route', from, to, mode }, signal)) as { routes: Trip[] }).routes
    },
  }
}
