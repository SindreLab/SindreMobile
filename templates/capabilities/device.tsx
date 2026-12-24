import { useEffect, useRef, useState } from 'react'
import { Action, Entry, Group, Screen } from 'sindremobile/ui'
import { bluetooth, type BluetoothDevice } from 'sindremobile/hardware/bluetooth'
/** 只操作用户明确选中的 BLE 设备。标准电量特征只读，不盲写任意设备。 */
export default function DeviceDesk() {
  const [list, setList] = useState<BluetoothDevice[]>([]),
    [active, setActive] = useState<BluetoothDevice | null>(null)
  const [note, setNote] = useState('点击搜索，再选择自己的外设。'),
    [busy, setBusy] = useState(false)
  const alive = useRef(true),
    task = useRef<AbortController | null>(null),
    id = useRef<string | null>(null)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      task.current?.abort()
      if (id.current) void bluetooth.disconnect(id.current)
    }
  }, [])
  async function run(fn: (s: AbortSignal) => Promise<void>) {
    if (task.current) return
    const c = new AbortController()
    task.current = c
    setBusy(true)
    try {
      await fn(c.signal)
    } catch (e) {
      if (alive.current) setNote(e instanceof Error ? e.message : '操作未完成。')
    } finally {
      task.current = null
      if (alive.current) setBusy(false)
    }
  }
  const notice = (s: string) => {
    if (alive.current) setNote(s)
  }
  async function scan(signal: AbortSignal) {
    const r = await bluetooth.scan({ durationMs: 3000, signal })
    if (!r.ok) {
      notice(r.message)
      return
    }
    if (alive.current) {
      setList(r.value)
      notice(r.value.length ? '请选择你的外设。' : '这次没有发现设备。')
    }
  }
  async function connect(d: BluetoothDevice, signal: AbortSignal) {
    const r = await bluetooth.connect(d.id, { signal })
    if (!r.ok) {
      notice(r.message)
      return
    }
    if (!alive.current || signal.aborted) {
      await bluetooth.disconnect(d.id)
      return
    }
    id.current = d.id
    setActive(d)
    notice('已建立应用内连接，不等于系统配对。')
  }
  async function battery(signal: AbortSignal) {
    if (!id.current) return
    const r = await bluetooth.read({
      deviceId: id.current,
      serviceId: '0000180f-0000-1000-8000-00805f9b34fb',
      characteristicId: '00002a19-0000-1000-8000-00805f9b34fb',
      signal,
    })
    if (!r.ok) {
      notice(r.message)
      return
    }
    const bytes = new Uint8Array(r.value)
    notice(
      bytes.length === 1 && bytes[0] <= 100 ? '设备电量 ' + bytes[0] + '%' : '设备没有返回标准电量值。',
    )
  }
  return (
    <Screen title="附近设备" caption="前台按需扫描，明确连接自己的设备后，可尝试读取标准电量。">
      {!active ? (
        <>
          <Group title="搜索">
            <Action busy={busy} onPress={() => void run(scan)}>
              搜索蓝牙设备
            </Action>
          </Group>
          <Group title="发现的设备" variant="list">
            {!list.length && <Entry title="尚无可选择设备" />}
            {list.map((d) => (
              <Group
                key={d.id}
                title={d.name || '未命名外设'}
                action={
                  <Action secondary busy={busy} onPress={() => void run((s) => connect(d, s))}>
                    连接
                  </Action>
                }
              >
                <Entry title={d.rssi === undefined ? '强度未知' : '信号 ' + d.rssi + ' dBm'} />
              </Group>
            ))}
          </Group>
        </>
      ) : (
        <Group title={active.name || '当前设备'}>
          <Action busy={busy} onPress={() => void run(battery)}>
            读取电量
          </Action>
          <Action
            secondary
            busy={busy}
            onPress={() =>
              void run(async () => {
                const r = await bluetooth.disconnect(active.id)
                if (r.ok) {
                  id.current = null
                  if (alive.current) setActive(null)
                  notice('连接已关闭。')
                } else notice(r.message)
              })
            }
          >
            断开连接
          </Action>
        </Group>
      )}
      {busy && (
        <Action secondary onPress={() => task.current?.abort()}>
          取消等待
        </Action>
      )}
      <Entry tone="info" title={note} />
    </Screen>
  )
}
