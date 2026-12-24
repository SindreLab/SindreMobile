import assert from 'node:assert/strict'
import test from 'node:test'
import { createMapData } from '../src/map/data.ts'
import { createAmapDataServer } from '../src/map/server.ts'
import { createFence } from '../src/map/fence.ts'
const a = { latitude: 39.9, longitude: 116.4, crs: 'GCJ02' },
  b = { latitude: 39.92, longitude: 116.41, crs: 'GCJ02' }
test('自有服务按高德官方协议解析地点、逆地理编码、周边及真实道路字段；仅合成协议夹具', async () => {
  const requests = []
  const server = createAmapDataServer({
    key: 'test-provider-only',
    fetch: async (input, init) => {
      const u = new URL(input)
      requests.push(u)
      assert.equal(u.origin, 'https://restapi.amap.com')
      assert.equal(init.redirect, 'error')
      let body = {}
      if (u.pathname.endsWith('/geo'))
        body = { geocodes: [{ location: '116.4,39.9', formatted_address: '示例地址' }] }
      else if (u.pathname.endsWith('/regeo'))
        body = { regeocode: { formatted_address: '示例位置' } }
      else if (u.pathname.includes('/place/'))
        body = { pois: [{ name: '示例公园', location: '116.4,39.9' }] }
      else body = { route: { paths: [{ distance: '2130', duration: '1500' }] } }
      return Response.json({ ...body, status: '1' })
    },
  })
  const data = createMapData(server)
  assert.deepEqual(await data.geocode('示例地址', '示例市'), [{ ...a, name: '示例地址' }])
  assert.equal(await data.reverseGeocode(a), '示例位置')
  assert.equal((await data.searchPlaces('公园', '示例市'))[0].name, '示例公园')
  assert.equal((await data.searchNearby('公园', a))[0].latitude, 39.9)
  assert.deepEqual(await data.getRoute(a, b), [{ distanceMeters: 2130, durationSeconds: 1500 }])
  assert.equal(requests[4].searchParams.get('origin'), '116.400000,39.900000')
})
test('用户取消、混合坐标、不可用凭证和超预算响应均不伪造地理结果', async () => {
  let calls = 0
  const server = createAmapDataServer({
    key: 'synthetic-secret',
    fetch: async () => {
      calls++
      return Response.json({ status: '0', info: 'private upstream returned value' })
    },
  })
  const data = createMapData(server),
    c = new AbortController()
  c.abort()
  await assert.rejects(data.reverseGeocode({ ...a, crs: 'WGS84' }), /GCJ02/)
  await assert.rejects(data.searchPlaces('p', 'c', c.signal), /取消/)
  assert.equal(calls, 0)
  await assert.rejects(
    data.searchPlaces('p', 'c'),
    (e) => !String(e).includes('private') && !String(e).includes('synthetic-secret'),
  )
  assert.equal(calls, 1)
  const huge = createMapData(
    createAmapDataServer({
      key: 'fixture',
      fetch: async () => new Response('x', { headers: { 'content-length': '300000' } }),
    }),
  )
  await assert.rejects(huge.geocode('示例'))
})
test('前台围栏考虑精度、缓冲与时间顺序：未知不产生进入/离开，不需定位或网络权限', () => {
  const f = createFence(a, 100, { hysteresisMeters: 10 }),
    fix = (latitude, time, accuracyMeters) => ({ ...a, latitude, time, accuracyMeters })
  assert.equal(f.update(fix(a.latitude, 1, 2)).change, null)
  const near = f.update(fix(a.latitude + 0.0009, 2, 30))
  assert.equal(near.certain, false)
  assert.equal(near.state, 'inside')
  assert.equal(f.update(fix(a.latitude + 0.003, 3, 3)).change, 'leave')
  assert.equal(f.update(fix(a.latitude, 4, 5)).change, 'enter')
  assert.throws(() => f.update(fix(a.latitude, 3, 1)))
  f.reset()
  assert.equal(f.getState(), 'unknown')
})

test('本地 WGS84 定位也能判断同坐标系围栏，错系不会污染下次采样时间', () => {
  const g = createFence({ ...a, crs: 'WGS84' }, 120)
  assert.throws(() => g.update({ ...a, accuracyMeters: 5, time: 1 }))
  assert.equal(g.update({ ...a, crs: 'WGS84', accuracyMeters: 5, time: 1 }).state, 'inside')
})
