import { capabilityFailure } from '../../platform/capability.ts'
import { createGatt } from './gatt.ts'
export type { BleService, BleCharacteristic, GattService, GattTarget, GattRead, GattWrite, GattSubscription } from './gatt.ts'
import { checkedText, method, native, openSystemSettings, NativeIssue, optional, systemInfo, wechat, type WechatContext, type NativeWait } from '../../platform/wechat.ts'

export type BluetoothDevice = { id: string; name?: string; rssi?: number }
export type BluetoothScan = { durationMs?: number; services?: readonly string[]; signal?: AbortSignal }
type AdapterState = { available?: boolean; discovering?: boolean }
type DeviceList = { devices?: { deviceId?: string; name?: string; localName?: string; RSSI?: number }[] }
type LinkEvent = { deviceId?: string; connected?: boolean }
type EventHook<T> = (fn: (event: T) => void) => void
type Session = { busy: boolean; owned: boolean; ids: Map<string, symbol>; pending?: string; lost?: boolean; removeLink?: () => void }
const sessions = new WeakMap<object, Session>()
const gatt = createGatt({
  link(host, id) { return host.runtime && sessions.get(host.runtime)?.ids.get(id) },
  async run(host, id, task) {
    const session = sessionFor(host)
    return inSession(host, session, async () => {
      if (!session.ids.has(id)) throw new NativeIssue('unavailable', '请先通过本 SDK 连接选中的蓝牙设备。')
      return task()
    })
  },
})
const fallback = { unsupported: '此端未接入蓝牙低功耗操作；可使用设备提供的其他连接方式。' }
const cleanupOptions = { timeoutMs: 1800 }
function cleanupWarning(host: WechatContext) {
  capabilityFailure('bluetooth.cleanup', host.platform, 'unavailable', '暂未确认蓝牙资源已释放。')
}
function lateCleanup(host: WechatContext, api: string, args: Record<string, unknown> = {}) {
  void Promise.resolve().then(() => native(host, api, args, cleanupOptions)).catch(() => cleanupWarning(host))
}
function ensureNotAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new NativeIssue('cancelled')
}
function mapFailure(fault: NativeIssue): never {
  if (fault.code === 10009) throw new NativeIssue('unsupported')
  if (fault.code === 10001 || fault.code === 10002 || fault.code === 10012) {
    throw new NativeIssue('unavailable', '找不到可用蓝牙或设备；请检查开关、权限和距离。')
  }
  throw fault
}
function sessionFor(host: WechatContext): Session {
  method(host, 'getBluetoothAdapterState')
  const runtime = host.runtime!
  const existing = sessions.get(runtime)
  if (existing) return existing
  const created = { busy: false, owned: false, ids: new Map<string, symbol>() }
  sessions.set(runtime, created)
  return created
}

/** 保留其他模块打开的适配器，只释放本 SDK 持有且已空闲的资源。 */
async function release(host: WechatContext, session: Session) {
  if (session.ids.size || session.pending) return
  try { session.removeLink?.() }
  finally {
    session.removeLink = undefined
    if (session.owned) {
      await native(host, 'closeBluetoothAdapter', {}, cleanupOptions)
      session.owned = false
    }
  }
}
async function acquire(host: WechatContext, session: Session, wait?: NativeWait): Promise<AdapterState> {
  const platform = systemInfo<{ bluetoothAuthorized?: string }>(host, 'getAppAuthorizeSetting')
  if (platform?.bluetoothAuthorized === 'denied') throw new NativeIssue('permission_denied', '未允许微信使用蓝牙，请在系统授权设置中检查。')
  if (systemInfo<{ bluetoothEnabled?: boolean }>(host, 'getSystemSetting')?.bluetoothEnabled === false)
    throw new NativeIssue('unavailable', '请在设备设置中开启蓝牙。')
  try {
    const state = await native<AdapterState>(host, 'getBluetoothAdapterState', {}, wait)
    if (state?.available !== true) throw new NativeIssue('unavailable', '蓝牙适配器暂不可用。')
    return state
  } catch (fault) {
    if ((fault as NativeIssue).code !== 10000) throw fault
  }
  method(host, 'closeBluetoothAdapter') // 不满足清理能力时不启动适配器。
  // 每次点击只初始化一次。丢弃本地等待以后若原生迟到，补释放本次开启的模块。
  await native(host, 'openBluetoothAdapter', {}, wait, () => {
    if (!session.busy && !session.ids.size) lateCleanup(host, 'closeBluetoothAdapter')
  })
  session.owned = true
  const state = await native<AdapterState>(host, 'getBluetoothAdapterState', {}, wait)
  if (state?.available !== true) throw new NativeIssue('unavailable', '蓝牙适配器暂不可用。')
  return state
}
async function inSession<T>(host: WechatContext, session: Session, task: () => Promise<T>): Promise<T> {
  if (session.busy) throw new NativeIssue('unavailable', '蓝牙正在处理另一个任务，请等待完成。')
  session.busy = true
  let succeeded = false
  try { const value = await task(); succeeded = true; return value }
  catch (fault) { return mapFailure(fault as NativeIssue) }
  finally {
    try { await release(host, session) }
    catch { if (succeeded) throw new NativeIssue('unavailable', '尚未确认蓝牙资源已释放，请检查设备状态。'); cleanupWarning(host) }
    finally { session.busy = false }
  }
}
function listenForDisconnect(host: WechatContext, session: Session) {
  if (session.removeLink) return
  const on = method<EventHook<LinkEvent>>(host, 'onBLEConnectionStateChange')
  const off = method<EventHook<LinkEvent>>(host, 'offBLEConnectionStateChange')
  const handler = (event: LinkEvent) => {
    const id = event?.deviceId
    if (event?.connected !== false || typeof id !== 'string') return
    if (session.pending === id) { session.lost = true; return }
    if (!session.ids.delete(id)) return
    gatt.dropped(host, id)
    if (!session.busy) {
      session.busy = true
      void release(host, session).catch(() => cleanupWarning(host)).finally(() => { session.busy = false })
    }
  }
  on(handler)
  session.removeLink = () => off(handler)
}
function dwell(ms: number, signal?: AbortSignal): Promise<void> {
  ensureNotAborted(signal)
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { clear(); resolve() }, ms)
    const abort = () => { clear(); reject(new NativeIssue('cancelled')) }
    const clear = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
    signal?.addEventListener('abort', abort, { once: true })
  })
}

export const bluetooth = {
  ...gatt.api,
  /** 用户选择设备后调用。仅 Android 微信：在系统页完成配对，返回后查询的仍是同一台设备。 */
  async pair(deviceId: string, options: NativeWait = {}) {
    const host = wechat()
    return optional('bluetooth.pair', host, async () => {
      const id = checkedText(deviceId, '请选择要配对的设备。')
      const os = systemInfo<{ platform?: string }>(host, 'getDeviceInfo')?.platform ??
        systemInfo<{ platform?: string }>(host, 'getSystemInfoSync')?.platform
      if (os !== 'android') throw new NativeIssue('unsupported', '此端没有可复查的系统蓝牙配对接口。')
      method(host, 'isBluetoothDevicePaired')
      const session = sessionFor(host)
      return inSession(host, session, async () => {
        ensureNotAborted(options.signal)
        await acquire(host, session, { signal: options.signal })
        // 不替用户提交 PIN；进入设置后只验证所选 ID，不能以已连接、打开设置或别的设备替代。
        await openSystemSettings(host, 'openSystemBluetoothSetting', options.timeoutMs ?? 90_000, options.signal)
        await native(host, 'isBluetoothDevicePaired', { deviceId: id }, { signal: options.signal })
        return { id }
      })
    }, fallback)
  },
  /** 例：await bluetooth.scan()；只搜索这一轮实际广播，按设备 ID 去重。 */
  async scan(options: BluetoothScan = {}) {
    const host = wechat()
    return optional('bluetooth.scan', host, async () => {
      const { durationMs = 4000, services, signal } = options
      ensureNotAborted(signal)
      if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > 15_000)
        throw new NativeIssue('execution_failed', '蓝牙搜索时长须在 1 至 15000 毫秒之间。')
      if (services && (!Array.isArray(services) || services.some(value => typeof value !== 'string' || !value.length)))
        throw new NativeIssue('execution_failed', '请提供有效的蓝牙服务 UUID。')
      const on = method<EventHook<DeviceList>>(host, 'onBluetoothDeviceFound')
      const off = method<EventHook<DeviceList>>(host, 'offBluetoothDeviceFound')
      method(host, 'startBluetoothDevicesDiscovery')
      method(host, 'stopBluetoothDevicesDiscovery')
      const session = sessionFor(host)
      return inSession(host, session, async () => {
        const state = await acquire(host, session, { signal })
        if (state.discovering !== false) throw new NativeIssue('unavailable', '不能确认蓝牙空闲，本次没有启动搜索。')
        const devices = new Map<string, BluetoothDevice>()
        let listening = true
        const collect = (event: DeviceList) => {
          if (!listening || !Array.isArray(event?.devices)) return
          for (const device of event.devices) {
            const id = device?.deviceId
            if (typeof id !== 'string' || !id.length || (!devices.has(id) && devices.size >= 128)) continue
            const previous = devices.get(id)
            const name = [device.localName, device.name, previous?.name].find(value => typeof value === 'string' && value.length)
            const rssi = typeof device.RSSI === 'number' && Number.isFinite(device.RSSI) ? device.RSSI : previous?.rssi
            devices.set(id, { id, ...(name ? { name } : {}), ...(rssi !== undefined ? { rssi } : {}) })
          }
        }
        on(collect)
        let scanned = false, requested = false
        try {
          ensureNotAborted(signal)
          requested = true
          await native(host, 'startBluetoothDevicesDiscovery', { ...(services?.length ? { services: [...services] } : {}),
            allowDuplicatesKey: false }, { signal })
          await dwell(durationMs, signal)
          scanned = true
          return [...devices.values()]
        } finally {
          listening = false
          try { off(collect) }
          finally {
            try { if (requested) await native(host, 'stopBluetoothDevicesDiscovery', {}, cleanupOptions) }
            catch { if (scanned) throw new NativeIssue('unavailable', '蓝牙搜索结束但未确认资源释放。') }
          }
        }
      })
    }, fallback)
  },

  /** 例：await bluetooth.connect(device.id)；只连接用户选中的 BLE 外设，不自动配对，也不保证配对。 */
  async connect(deviceId: string, options: NativeWait = {}) {
    const host = wechat()
    return optional('bluetooth.connect', host, async () => {
      const id = checkedText(deviceId, '请选中一个蓝牙设备。')
      const { signal, timeoutMs = 10_000 } = options
      ensureNotAborted(signal)
      if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 30_000)
        throw new NativeIssue('execution_failed', '蓝牙连接超时须在 1 至 30000 毫秒之间。')
      method(host, 'createBLEConnection')
      method(host, 'closeBLEConnection')
      method(host, 'onBLEConnectionStateChange')
      method(host, 'offBLEConnectionStateChange')
      const session = sessionFor(host)
      return inSession(host, session, async () => {
        if (session.ids.has(id)) throw new NativeIssue('unavailable', '该设备已由本 SDK 管理，请勿重复连接。')
        await acquire(host, session, { signal })
        ensureNotAborted(signal)
        listenForDisconnect(host, session)
        session.pending = id; session.lost = false
        try {
          try {
            await native(host, 'createBLEConnection', { deviceId: id, timeout: timeoutMs }, { timeoutMs: timeoutMs + 1000, signal }, () => {
              if (!session.ids.has(id) && session.pending !== id) lateCleanup(host, 'closeBLEConnection', { deviceId: id })
            })
          } catch (cause) {
            const reason = (cause as NativeIssue).reason
            if (reason === 'cancelled' || reason === 'unavailable') {
              await native(host, 'closeBLEConnection', { deviceId: id }, cleanupOptions).catch(fault => {
                if ((fault as NativeIssue).code !== 10006) cleanupWarning(host)
              })
            }
            throw cause
          }
          if (session.lost) throw new NativeIssue('unavailable', '设备在连接过程中已断开。')
          session.ids.set(id, Symbol())
          return { id }
        } finally { session.pending = undefined }
      })
    }, fallback)
  },

  /** 例：await bluetooth.disconnect(device.id)；仅关闭本 SDK 成功连接的设备。 */
  async disconnect(deviceId: string) {
    const host = wechat()
    return optional('bluetooth.disconnect', host, async () => {
      const id = checkedText(deviceId, '请指定要断开的蓝牙设备。')
      const session = sessionFor(host)
      return inSession(host, session, async () => {
        if (!session.ids.has(id)) throw new NativeIssue('unavailable', '本 SDK 未持有这个连接。')
        try { await native(host, 'closeBLEConnection', { deviceId: id }, cleanupOptions) }
        catch (fault) { if ((fault as NativeIssue).code !== 10006) throw fault }
        session.ids.delete(id)
        gatt.dropped(host, id)
        return { id }
      })
    }, fallback)
  },
}
