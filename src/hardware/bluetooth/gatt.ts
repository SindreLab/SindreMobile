import { capabilityFailure, type Result } from '../../platform/capability.ts'
import { checkedText, issue, method, native, NativeIssue, optional, wechat, type NativeWait, type WechatContext } from '../../platform/wechat.ts'

export type BleService = { id: string; primary: boolean }
export type BleCharacteristic = { id: string; read: boolean; write: boolean; notify: boolean; indicate: boolean;
  writeDefault?: boolean; writeNoResponse?: boolean }
export type GattService = { deviceId: string; serviceId: string }
export type GattTarget = GattService & { characteristicId: string }
export type GattRead = GattTarget & NativeWait
export type GattWrite = GattRead & { value: ArrayBuffer | ArrayBufferView; writeType?: 'write' | 'writeNoResponse' }
export type GattSubscription = { unsubscribe: () => Promise<Result<void>> }

type NativeValue = Partial<GattTarget> & { value?: unknown }
type Hook = (callback: (event: NativeValue) => void) => void
type LinkAccess = {
  link(host: WechatContext, deviceId: string): symbol | undefined
  run<T>(host: WechatContext, deviceId: string, task: () => Promise<T>): Promise<T>
}
type State = {
  reads: Map<string, { peer: string; drop: () => void }>
  stale: Map<string, string>
  subscriptions: Map<string, { peer: string; drop: () => void }>
}
const timeoutDefault = 5000
const missing = { unsupported: '当前端没有接入 BLE 特征操作；不会改用扫码或伪造数据。' }

function uuid(value: unknown): string {
  if (typeof value !== 'string') return ''
  if (/^[a-f0-9]{4}(?:[a-f0-9]{4})?$/i.test(value)) return value.toLowerCase().padStart(8, '0') + '-0000-1000-8000-00805f9b34fb'
  if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) return value.toLowerCase()
  return ''
}
function service(target: GattService): GattService {
  const deviceId = checkedText(target.deviceId, '请指定已连接的蓝牙设备。')
  if (!uuid(target.serviceId)) throw new NativeIssue('execution_failed', '蓝牙服务 UUID 不正确。')
  return { deviceId, serviceId: target.serviceId }
}
function characteristic(target: GattTarget): GattTarget {
  if (!uuid(target.characteristicId)) throw new NativeIssue('execution_failed', '蓝牙特征 UUID 不正确。')
  return { ...service(target), characteristicId: target.characteristicId }
}
const key = (target: GattTarget) => JSON.stringify([target.deviceId, uuid(target.serviceId), uuid(target.characteristicId)])
function matches(target: GattTarget, event: NativeValue) {
  return event?.deviceId === target.deviceId && uuid(event?.serviceId) === uuid(target.serviceId) &&
    uuid(event?.characteristicId) === uuid(target.characteristicId)
}
function waitOptions({ timeoutMs = timeoutDefault, signal }: NativeWait = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 30_000)
    throw new NativeIssue('execution_failed','特征操作超时须在 1 至 30000 毫秒之间。')
  if (signal?.aborted) throw new NativeIssue('cancelled')
  return { timeoutMs, signal }
}
function linkLost() { return new NativeIssue('unavailable', '蓝牙连接已断开，请重新连接。') }
function warn(host: WechatContext, name: string) {
  capabilityFailure(name, host.platform, 'unavailable', '蓝牙回调或资源释放没有完成。')
}

/** 给单个现有 BLE 会话补 GATT 操作，不创建第二套连接/权限管理器。 */
export function createGatt(access: LinkAccess) {
  const states = new WeakMap<object, State>()
  function stateOf(host: WechatContext) {
    if (!host.runtime) throw new NativeIssue('unsupported')
    let state = states.get(host.runtime)
    if (!state) {
      state = { reads: new Map(), stale: new Map(), subscriptions: new Map() }
      states.set(host.runtime, state)
    }
    return state
  }
  function listeners(host: WechatContext) {
    return [method<Hook>(host, 'onBLECharacteristicValueChange'), method<Hook>(host, 'offBLECharacteristicValueChange')] as const
  }
  function dropped(host: WechatContext, peer: string) {
    const state = host.runtime && states.get(host.runtime)
    if (!state) return
    for (const value of state.reads.values()) if (value.peer === peer) value.drop()
    for (const value of state.subscriptions.values()) if (value.peer === peer) value.drop()
    for (const [id, value] of state.stale) if (value === peer) state.stale.delete(id)
  }

  async function read(host: WechatContext, target: GattTarget, options: NativeWait) {
    const state = stateOf(host), id = key(target)
    const { timeoutMs, signal } = waitOptions(options)
    if (state.stale.has(id)) throw new NativeIssue('unavailable', '上次操作尚未确认结束，请重连后再读取该特征。')
    if (state.subscriptions.has(id)) throw new NativeIssue('unavailable', '该特征正在接收通知，请先退订再读取。')
    const [on, off] = listeners(host)
    method(host, 'readBLECharacteristicValue')
    let issued = false
    let reject!: (cause: NativeIssue) => void
    let resolve!: (data: ArrayBuffer) => void
    const data = new Promise<ArrayBuffer>((yes, no) => { resolve = yes; reject = no })
    // 订阅安装时可能先交付缓存事件。只有当前读请求已发出后的同一三元组才可参与结果。
    const listener = (event: NativeValue) => {
      if (!issued || signal?.aborted || !matches(target, event)) return
      if (!(event.value instanceof ArrayBuffer)) reject(new NativeIssue('execution_failed', '设备没有返回有效的二进制值。'))
      else resolve(event.value.slice(0))
    }
    const abort = () => reject(new NativeIssue('cancelled'))
    const timer = setTimeout(() => reject(new NativeIssue('unavailable', '等待蓝牙特征值超时。')), timeoutMs)
    let registered = false
    try {
      on(listener); registered = true
      state.reads.set(id, { peer: target.deviceId, drop: () => reject(linkLost()) })
      signal?.addEventListener('abort', abort, { once: true })
      const [, value] = await Promise.all([Promise.resolve().then(() => {
        if (signal?.aborted) throw new NativeIssue('cancelled')
        issued = true
        return native(host, 'readBLECharacteristicValue', target, { timeoutMs, signal })
      }), data])
      if (!access.link(host, target.deviceId)) throw linkLost()
      return value
    } catch (cause) {
      // 同一特征的读回调无请求 ID，超时/取消后不能把迟到值误作下一次请求。
      if (issued && access.link(host, target.deviceId) && ['unavailable','cancelled'].includes(issue(cause).reason))
        state.stale.set(id, target.deviceId)
      throw cause
    } finally {
      issued = false
      clearTimeout(timer); signal?.removeEventListener('abort', abort); state.reads.delete(id)
      if (registered) { try { off(listener) } catch { warn(host, 'bluetooth.read.cleanup') } }
    }
  }

  async function subscribe(host: WechatContext, target: GattTarget, options: NativeWait, onValue: (data: ArrayBuffer) => void) {
    const state = stateOf(host), id = key(target)
    const { timeoutMs, signal } = waitOptions(options)
    if (typeof onValue !== 'function') throw new NativeIssue('execution_failed', '请提供蓝牙通知回调。')
    if (state.stale.has(id)) throw new NativeIssue('unavailable', '该特征上次操作尚未确认结束，请重连。')
    if (state.subscriptions.has(id)) throw new NativeIssue('unavailable', '该特征已有订阅，请先退订。')
    const currentLink = access.link(host, target.deviceId)
    const sameLink = () => currentLink !== undefined && access.link(host, target.deviceId) === currentLink
    const [on, off] = listeners(host)
    method(host, 'notifyBLECharacteristicValueChange')
    let active = false, registered = false, closed = false
    let queued: ArrayBuffer | undefined
    let stopping: Promise<Result<void>> | undefined
    const notify = (enabled: boolean, config: NativeWait, late?: () => void) =>
      native(host, 'notifyBLECharacteristicValueChange', { ...target, state: enabled }, config, late)
    const deliver = (data: ArrayBuffer) => {
      try { void Promise.resolve(onValue(data)).catch(() => warn(host, 'bluetooth.subscribe.callback')) }
      catch { warn(host, 'bluetooth.subscribe.callback') }
    }
    const listener = (event: NativeValue) => {
      if (closed || !registered || signal?.aborted || !matches(target, event) || !(event.value instanceof ArrayBuffer)) return
      const data = event.value.slice(0)
      if (active) deliver(data)
      else queued = data
    }
    const silence = () => {
      active = false; queued = undefined
      signal?.removeEventListener('abort', abort)
      if (registered) {
        registered = false
        try { off(listener) } catch { warn(host, 'bluetooth.unsubscribe.cleanup') }
      }
    }
    const drop = () => {
      closed = true
      silence()
      if (state.subscriptions.get(id) === record) state.subscriptions.delete(id)
    }
    const unsubscribe = () => {
      silence()
      if (stopping) return stopping
      stopping = optional('bluetooth.unsubscribe', host, async () => {
        if (closed || !sameLink()) { drop(); return }
        // 本地先停，设备侧失败则保留占位和重试入口，不继续分发或假报成功。
        await notify(false, { timeoutMs })
        drop()
      }, missing).finally(() => { stopping = undefined })
      return stopping
    }
    const abort = () => { void unsubscribe() }
    const record = { peer: target.deviceId, drop }
    let initiated = false
    try {
      on(listener); registered = true
      state.subscriptions.set(id, record)
      if (signal?.aborted) throw new NativeIssue('cancelled')
      initiated = true
      await notify(true, { timeoutMs, signal }, () => {
        // 如果当前无新的订阅接手此特征，补停止本次迟到的宿主回调。
        const current = state.subscriptions.get(id)
        if ((!current || current === record) && sameLink())
          void Promise.resolve().then(() => notify(false, { timeoutMs })).catch(() => warn(host, 'bluetooth.unsubscribe.cleanup'))
      })
      if (closed || !sameLink()) throw linkLost()
      if (signal?.aborted) throw new NativeIssue('cancelled')
      signal?.addEventListener('abort', abort, { once: true })
      active = true
      if (queued) { const first = queued; queued = undefined; deliver(first) }
      return { unsubscribe } satisfies GattSubscription
    } catch (cause) {
      silence()
      if (initiated && sameLink() && ['cancelled','unavailable'].includes(issue(cause).reason)) {
        // 原生的 enable 可能比 disable 更晚完成，不在同一连接复用含迟到事件的特征。
        state.stale.set(id, target.deviceId)
        await unsubscribe()
      }
      drop()
      throw cause
    }
  }

  return {
    dropped,
    api: {
      /** 例：await bluetooth.getServices(device.id) */
      async getServices(deviceId: string) {
        const host = wechat()
        return optional('bluetooth.getServices', host, async () => {
          const peer = checkedText(deviceId, '请指定已连接的蓝牙设备。')
          return access.run(host, peer, async () => {
            const reply = await native<{ services?: { uuid?: string; isPrimary?: boolean }[] }>(
              host, 'getBLEDeviceServices', { deviceId: peer })
            if (!access.link(host, peer)) throw linkLost()
            if (!Array.isArray(reply?.services) || reply.services.some(item => !uuid(item?.uuid))) throw new NativeIssue('execution_failed')
            return reply.services.map(item => ({ id: item.uuid!, primary: item.isPrimary === true } satisfies BleService))
          })
        }, missing)
      },
      /** 例：await bluetooth.getCharacteristics({ deviceId, serviceId }) */
      async getCharacteristics(target: GattService) {
        const host = wechat()
        return optional('bluetooth.getCharacteristics', host, async () => {
          const selected = service(target)
          return access.run(host, selected.deviceId, async () => {
            const reply = await native<{ characteristics?: { uuid?: string; properties?: Partial<BleCharacteristic> }[] }>(
              host, 'getBLEDeviceCharacteristics', selected)
            if (!access.link(host, selected.deviceId)) throw linkLost()
            if (!Array.isArray(reply?.characteristics) || reply.characteristics.some(item => !uuid(item?.uuid))) throw new NativeIssue('execution_failed')
            return reply.characteristics.map(item => ({ id: item.uuid!, read: item.properties?.read === true, write: item.properties?.write === true,
              notify: item.properties?.notify === true, indicate: item.properties?.indicate === true,
              ...(typeof item.properties?.writeDefault === 'boolean' ? { writeDefault: item.properties.writeDefault } : {}),
              ...(typeof item.properties?.writeNoResponse === 'boolean' ? { writeNoResponse: item.properties.writeNoResponse } : {}),
            } satisfies BleCharacteristic))
          })
        }, missing)
      },
      /** 例：await bluetooth.read({ deviceId, serviceId, characteristicId }) */
      async read(options: GattRead) {
        const host = wechat()
        return optional('bluetooth.read', host, async () => {
          const selected = characteristic(options)
          return access.run(host, selected.deviceId, () => read(host, selected, options))
        }, missing)
      },
      /** 例：await bluetooth.write({ deviceId, serviceId, characteristicId, value: new Uint8Array([1]) }) */
      async write(options: GattWrite) {
        const host = wechat()
        return optional('bluetooth.write', host, async () => {
          const selected = characteristic(options)
          return access.run(host, selected.deviceId, async () => {
            const { value, writeType } = options, config = waitOptions(options)
            if (!(value instanceof ArrayBuffer) && !ArrayBuffer.isView(value)) throw new NativeIssue('execution_failed', '请提供二进制数据。')
            if (writeType !== undefined && writeType !== 'write' && writeType !== 'writeNoResponse')
              throw new NativeIssue('execution_failed','写入类型不受支持。')
            const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
            const chunk = bytes.slice().buffer
            // 保持一次显式操作对应一次平台调用；不自动分包、重试或声称外设应用协议已确认。
            await native(host, 'writeBLECharacteristicValue', { ...selected, value: chunk, ...(writeType ? { writeType } : {}) }, config)
            if (!access.link(host, selected.deviceId)) throw linkLost()
            return { acceptedBytes: chunk.byteLength }
          })
        }, missing)
      },
      /** 例：await bluetooth.subscribe({ deviceId, serviceId, characteristicId }, onValue) */
      async subscribe(options: GattRead, onValue: (data: ArrayBuffer) => void) {
        const host = wechat()
        return optional('bluetooth.subscribe', host, async () => {
          const selected = characteristic(options)
          return access.run(host, selected.deviceId, () => subscribe(host, selected, options, onValue))
        }, missing)
      },
    },
  }
}
