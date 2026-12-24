import { MapDataPanel } from './MapDataPanel'
import { useState } from 'react'
import { Action, Entry, Group, ManualInput, Screen } from 'sindremobile/ui'
import { map, type Place } from 'sindremobile/map'
const start = {
  name: '示例起点',
  longitude: 116.478346,
  latitude: 39.997361,
  crs: 'GCJ02',
} satisfies Place
const finish = {
  name: '示例终点',
  longitude: 116.3246,
  latitude: 39.966577,
  crs: 'GCJ02',
} satisfies Place
/** 默认只显示已知示例点，不请求用户位置；点击后才交给所选平台。 */
export default function MapTools() {
  const [query, setQuery] = useState(''),
    [message, setMessage] = useState('尚未发送地图请求。')
  async function open(action: () => Promise<{ ok: true } | { ok: false; message: string }>) {
    const r = await action()
    setMessage(r.ok ? '已交给地图应用；不是到达或导航成功确认。' : r.message)
  }
  return (
    <Screen
      title="地图路线"
      caption="用两个指定地点查看行程，只有点按才将选定地点或搜索词交给地图；不会向高德发送你的当前位置。"
    >
      <Group title="示例行程" variant="list">
        <Entry title={start.name} note="116.478346, 39.997361 · GCJ02" />
        <Entry title={finish.name} note="116.324600, 39.966577 · GCJ02" />
      </Group>
      <Group title="打开外部地图">
        <Action onPress={() => void open(() => map.route(start, finish, 'walk'))}>
          在高德查看步行路线
        </Action>
        <Action secondary onPress={() => void open(() => map.open(finish))}>
          只打开终点
        </Action>
        <Action secondary onPress={() => void open(() => map.navigate(start, finish, 'walk'))}>
          尝试唤起高德导航
        </Action>
      </Group>
      <Group title="示例城市：北京">
        <ManualInput label="要在地图中搜索的关键词" value={query} onChange={setQuery} />
        <Action
          secondary
          busy={!query.trim()}
          onPress={() => void open(() => map.search(query, { city: '北京' }))}
        >
          在高德搜索
        </Action>
      </Group>
      <Entry tone="info" title={message} />
      <MapDataPanel from={start} to={finish} />
    </Screen>
  )
}
