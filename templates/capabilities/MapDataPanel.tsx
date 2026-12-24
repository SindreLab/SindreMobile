import { useEffect, useRef, useState } from 'react'
import { Action, Entry, Group, ManualInput } from 'sindremobile/ui'
import { configuredDesk, type Desk } from './adapter'
import { Password } from './parts'
import type { MapPoint } from 'sindremobile/map/data'
/** 独立展开后才要求认证；用户先选定动作，绝不将键入文本/系统位置自动发送给高德。 */
export function MapDataPanel({ from, to }: { from: MapPoint; to: MapPoint }) {
  const [expanded, setExpanded] = useState(false),
    [signed, setSigned] = useState(false),
    [code, setCode] = useState(''),
    [keyword, setKeyword] = useState(''),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState('')
  const ref = useRef<Desk | null>(null),
    alive = useRef(true),
    pending = useRef(false),
    controller = useRef<AbortController | null>(null)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      controller.current?.abort()
      if (ref.current) void ref.current.logout().catch(() => {})
    }
  }, [])
  async function run(task: (signal?: AbortSignal) => Promise<string>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setResult('')
    const c = typeof AbortController === 'function' ? new AbortController() : null
    controller.current = c
    try {
      const value = await task(c?.signal)
      if (alive.current && !c?.signal.aborted) setResult(value)
    } catch (e) {
      if (alive.current)
        setResult(
          c?.signal.aborted
            ? '已取消地图查询。'
            : e && typeof e === 'object' && 'status' in e && e.status === 503
              ? '工作区未配置高德 Web 服务，没有查询结果。'
              : '未取得结果；请检查工作区授权与地图服务。',
        )
    } finally {
      pending.current = false
      if (controller.current === c) controller.current = null
      if (alive.current) setBusy(false)
    }
  }
  const login = () =>
    run(async () => {
      const desk = configuredDesk()
      await desk.login(code)
      if (!alive.current) {
        await desk.logout()
        return ''
      }
      ref.current = desk
      setCode('')
      setSigned(true)
      return '仅在点击查询后才转交你选定的地点。'
    })
  const query = (f: (m: Desk['mapData'], signal?: AbortSignal) => Promise<string>) =>
    run(async (signal) => {
      if (!ref.current) throw Error()
      return f(ref.current.mapData, signal)
    })
  return (
    <Group title="工作区地图数据" variant="list">
      {!expanded ? (
        <Action secondary onPress={() => setExpanded(true)}>
          使用自己的地图服务
        </Action>
      ) : !signed ? (
        <>
          <Entry
            title="受保护的查询"
            note="使用维护者提供的 HTTPS 服务及高德 Web 授权；登录不会查询位置。"
          />
          <Password value={code} onChange={setCode} />
          <Action busy={busy || !code.trim()} onPress={() => void login()}>
            登录地图服务
          </Action>
        </>
      ) : (
        <>
          <ManualInput
            label="向高德查询的地点（示例城市：北京）"
            value={keyword}
            onChange={setKeyword}
          />
          <Action
            busy={busy || !keyword.trim()}
            onPress={() =>
              void query(async (m, s) => {
                const hits = await m.searchPlaces(keyword, '北京', s)
                return hits.length ? hits.map((p) => p.name).join(' · ') : '没有匹配的地点。'
              })
            }
          >
            查询地点列表
          </Action>
          <Action
            secondary
            busy={busy || !keyword.trim()}
            onPress={() =>
              void query(async (m, s) => {
                const hits = await m.geocode(keyword, '北京', s)
                return hits.length
                  ? hits.map((p) => p.name + '：' + p.longitude + ', ' + p.latitude).join(' · ')
                  : '没有匹配的地址。'
              })
            }
          >
            将输入地址转为坐标
          </Action>
          <Action
            secondary
            busy={busy}
            onPress={() => void query((m, s) => m.reverseGeocode(to, s))}
          >
            查询示例终点地址
          </Action>
          <Action
            secondary
            busy={busy}
            onPress={() =>
              void query(async (m, s) => {
                const routes = await m.getRoute(from, to, 'walk', s)
                return routes.length
                  ? '步行 ' +
                      routes[0].distanceMeters +
                      ' 米，约 ' +
                      Math.ceil(routes[0].durationSeconds / 60) +
                      ' 分钟。'
                  : '没有可用的步行路线。'
              })
            }
          >
            查询示例行程里程
          </Action>
          {busy && (
            <Action secondary onPress={() => controller.current?.abort()}>
              取消等待
            </Action>
          )}
          <Action
            secondary
            busy={busy}
            onPress={() =>
              void run(async () => {
                const desk = ref.current
                ref.current = null
                setSigned(false)
                setKeyword('')
                await desk?.logout()
                return '本次工作区地图会话已退出。'
              })
            }
          >
            退出地图服务
          </Action>
        </>
      )}
      {result && <Entry tone="info" title={result} />}
    </Group>
  )
}
