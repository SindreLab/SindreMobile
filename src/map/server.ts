import { mapQuery, mapReply, type MapPoint, type MapQuery, type MapReply } from './data.ts'
type Backend = { key: string; fetch?: typeof fetch }
const coordinate = (p: MapPoint) => p.longitude.toFixed(6) + ',' + p.latitude.toFixed(6)
const object = (x: unknown) =>
  x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {}
function number(v: unknown) {
  if (typeof v !== 'number' && (typeof v !== 'string' || !/^\d+(?:\.\d+)?$/.test(v)))
    throw Error('地图数据格式无效。')
  return Number(v)
}
function place(o: Record<string, unknown>, name: unknown) {
  const coords = typeof o.location === 'string' ? o.location.split(',') : []
  if (coords.length !== 2 || !coords.every((s) => /^-?\d+(?:\.\d+)?$/.test(s)))
    throw Error('地点坐标无效。')
  return { name, longitude: Number(coords[0]), latitude: Number(coords[1]), crs: 'GCJ02' }
}
async function limitedJSON(response: Response) {
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get('content-length') ?? 0) > 262144
  )
    throw Error('地图服务未返回可用数据。')
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value) continue
      size += value.length
      if (size > 262144) {
        await reader.cancel()
        throw Error('地图结果过大。')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const c of chunks) {
    bytes.set(c, offset)
    offset += c.length
  }
  return object(JSON.parse(new TextDecoder().decode(bytes)))
}
/** 只在应用自己的可信服务创建，禁止将 Web 服务 key 编译入前端，不在日志中输出地址/凭证。 */
export function createAmapDataServer({ key, fetch: send = globalThis.fetch }: Backend) {
  if (
    typeof document !== 'undefined' ||
    typeof (globalThis as { wx?: unknown }).wx !== 'undefined' ||
    (typeof navigator !== 'undefined' && navigator.product === 'ReactNative')
  )
    throw Error('此适配只能运行于自己的服务端。')
  if (
    typeof key !== 'string' ||
    !key.trim() ||
    key.length > 192 ||
    /[\s\u0000-\u001f]/.test(key) ||
    typeof send !== 'function'
  )
    throw Error('需要服务端已授权的高德 Web 服务配置。')
  return async (input: unknown, signal?: AbortSignal): Promise<MapReply> => {
    const q: MapQuery = mapQuery(input),
      params = new URLSearchParams({ key, output: 'JSON' })
    let path: string
    switch (q.task) {
      case 'geocode':
        path = 'geocode/geo'
        params.set('address', q.address)
        if (q.city) params.set('city', q.city)
        break
      case 'reverse':
        path = 'geocode/regeo'
        params.set('location', coordinate(q.point))
        params.set('extensions', 'base')
        break
      case 'search':
        path = 'place/text'
        params.set('city', q.city)
        params.set('citylimit', 'true')
        params.set('keywords', q.keyword)
        params.set('offset', '10')
        params.set('extensions', 'base')
        break
      case 'nearby':
        path = 'place/around'
        params.set('location', coordinate(q.point))
        params.set('radius', String(q.radiusMeters))
        params.set('keywords', q.keyword)
        params.set('offset', '10')
        params.set('extensions', 'base')
        break
      case 'route':
        path = 'direction/' + (q.mode === 'walk' ? 'walking' : 'driving')
        params.set('origin', coordinate(q.from))
        params.set('destination', coordinate(q.to))
        break
    }
    const abort = new AbortController(),
      cancel = () => abort.abort(),
      timeout = setTimeout(cancel, 8000)
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      if (signal?.aborted) throw Error('取消')
      const raw = await limitedJSON(
        await send('https://restapi.amap.com/v3/' + path + '?' + params.toString(), {
          signal: abort.signal,
          redirect: 'error',
          cache: 'no-store',
        }),
      )
      if (raw.status !== '1') throw Error('上游未授权或查询未成功。')
      let result: unknown
      if (q.task === 'reverse') result = { address: object(raw.regeocode).formatted_address }
      else if (q.task === 'route') {
        const routes = object(raw.route).paths
        if (!Array.isArray(routes)) throw Error('路线格式无效。')
        result = {
          routes: routes.slice(0, 20).map((row) => {
            const a = object(row)
            return { distanceMeters: number(a.distance), durationSeconds: number(a.duration) }
          }),
        }
      } else {
        const geocode = q.task === 'geocode',
          list = geocode ? raw.geocodes : raw.pois
        if (!Array.isArray(list)) throw Error('地点列表无效。')
        result = {
          places: list.slice(0, 25).map((row) => {
            const a = object(row)
            return place(a, geocode ? a.formatted_address : a.name)
          }),
        }
      }
      return mapReply(q, result)
    } catch {
      throw Error(
        abort.signal.aborted
          ? '地图查询已取消或超时。'
          : '地图查询未完成；请检查服务授权、网络或输入。',
      )
    } finally {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', cancel)
    }
  }
}
