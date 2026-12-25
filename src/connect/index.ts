import { call, getCallCapabilities } from './call.ts'
import {receiveFiles, sendDocument, getLocalDeviceIdentity} from './native-https.ts'
import { sendText, sendFile, sendFiles, shareClipboard } from './sending.ts'
import { getContactCard, scanSend, touchSend } from './contact.ts'
import { createReceiveCache } from './resume.ts'
import { createChatRoom } from './room.ts'
import { getSignalCodes, createSignalScanner } from './signal-qr.ts'
import { chat } from './chat.ts'
import { advertiseNative, nativeDiscovery, nativeNearbyHost, type NearbyAdvertiseOptions, type NearbyVisibility } from './native-discovery.ts'
export { configureNativeNearby } from './native-discovery.ts'
export type { NativeNearbyHost, NearbyAdvertiseOptions, NearbyVisibility } from './native-discovery.ts'
import { wechatDiscovery, discoveryController, type DiscoverySignal } from './wechat-discovery.ts'
import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'
import { wechat } from '../platform/wechat.ts'

export type NearbyPlatform = 'h5' | 'weapp' | 'android' | 'ios' | 'unknown'
export type NearbyAdvertisement = { id: string; label: string }
export type NearbyPeer = Readonly<NearbyAdvertisement & { identity: 'unverified' }>
export type NearbyTarget = Readonly<{ kind: 'peer'; peer: NearbyPeer } | { kind: 'address'; address: string }>
export type NearbyDriverMode = 'simulation' | 'trusted_transport' | 'platform_discovery'
type Scope = { signal: AbortSignal }
type DiscoveryScope = Scope & { service: '_sindremobile._tcp.'; maxPeers: number; windowMs: number }
type PairScope = Scope & { requestId: string; target: NearbyTarget }
export type NearbyPairReply = {
  requestId: string
} & (
  | { status: 'declined' }
  | { status: 'accepted'; peerId: string; address?: string; peerConfirmed: true; identityVerified: true; authenticatedTransport: true }
)

/** 由应用明确注入。可信驱动须验证身份、新鲜度和对端主动同意，不能将广播、连接码或地址当作认证。 */
export type NearbyDriver = {
  mode: NearbyDriverMode
  discover?(scope: DiscoveryScope): Promise<Result<readonly NearbyAdvertisement[]>>
  pair?(scope: PairScope): Promise<Result<NearbyPairReply>>
}
export type NearbyWait = { signal?: AbortSignal; timeoutMs?: number }
/** 设备发现的取样时长；timeoutMs 是包含宿主启动的总等待上限。 */
export type NearbyScanOptions = NearbyWait & { windowMs?: number }
export type NearbyPairOptions = NearbyWait & {
  /** 消费页面必须从用户真实操作取得同意；没有默认同意。 */
  confirm: (target: NearbyTarget, signal: AbortSignal) => boolean | Promise<boolean>
}
export type NearbyDiscovery = { mode: NearbyDriverMode; peers: readonly NearbyPeer[] }
export type NearbyPair = { state: 'simulated' | 'paired'; peerId: string }
type Stop = (issue: NearbyIssue) => void
const maxPeers = 32
const service = '_sindremobile._tcp.' as const
let instance = 0
class NearbyIssue extends Error {
  readonly reason: Reason
  constructor(reason: Reason, message = '') { super(message); this.reason = reason }
}
const messages: Record<Reason, string> = {
  unsupported: '当前端未配置已验证的局域网适配器。',
  permission_denied: '系统未授权局域网访问；请在适用的平台设置中检查。',
  unavailable: '暂时无法完成，请检查设备与权限后重新操作。',
  execution_failed: '操作未完成，未建立配对。',
  cancelled: '已取消等待，尚未确认新的配对。',
}
function platformOf(): NearbyPlatform {
  const h = nativeNearbyHost()
  if (h) return h.platform
  try {
    const value = process.env.TARO_ENV
    return value === 'h5' || value === 'weapp' ? value : 'unknown'
  } catch { return 'unknown' }
}
function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_.:-]{1,80}$/.test(id)
}
function labelOf(value: unknown): string {
  if (typeof value !== 'string') return ''
  const safe = value.slice(0, 256).replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim()
  return [...safe].slice(0, 64).join('')
}
function candidates(rows: readonly NearbyAdvertisement[]): Map<string, NearbyPeer> {
  if (!Array.isArray(rows) || rows.length > maxPeers * 4) throw new NearbyIssue('execution_failed', '无法读取发现结果。')
  const peers = new Map<string, NearbyPeer>()
  const duplicate = new Set<string>()
  for (const row of rows.slice(0, maxPeers * 4)) {
    if (!validId(row?.id)) continue
    const label = labelOf(row?.label)
    if (!label || duplicate.has(row.id)) continue
    const previous = peers.get(row.id)
    if (previous) {
      // 相同 ID 的相互矛盾声明不能替用户选择。
      if (previous.label !== label) { peers.delete(row.id); duplicate.add(row.id) }
      continue
    }
    if (peers.size < maxPeers) peers.set(row.id, Object.freeze({ id: row.id, label, identity: 'unverified' }))
  }
  return peers
}
function literalEndpoint(value: string): string {
  const match = typeof value === 'string' && /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{1,5})$/.exec(value.trim())
  if (match) {
    const parts = match.slice(1, 5), octets = parts.map(Number), [a, b] = octets, port = Number(match[5])
    const decimal = parts.every((part, i) => part === String(octets[i]) && octets[i] <= 255)
    const privateIp = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    if (decimal && privateIp && port > 0 && port <= 65535 && match[5] === String(port)) return octets.join('.') + ':' + port
  }
  throw new NearbyIssue('execution_failed', '请输入目标设备显示的内网 IPv4 地址和端口，例如 192.168.1.20:12345。')
}
function fromDriver<T>(reply: Result<T>): T {
  if (reply?.ok === true) return reply.value
  if (reply?.ok === false && Object.prototype.hasOwnProperty.call(messages, reply.reason)) throw new NearbyIssue(reply.reason)
  throw new NearbyIssue('execution_failed')
}
function deadline<T, S extends { readonly aborted: boolean }>(wait: NearbyWait, defaultMs: number, run: (signal: S) => Promise<T>,
  publishCancel: (cancel: Stop) => void, makeController: () => { signal: S; abort(): void }) {
  const ms = wait.timeoutMs ?? defaultMs
  if (!Number.isInteger(ms) || ms <= 0 || ms > 120_000) throw new NearbyIssue('execution_failed','等待时间须在 1 至 120000 毫秒之间。')
  if (wait.signal?.aborted) throw new NearbyIssue('cancelled')
  const controller = makeController()
  let stop!: Stop
  const aborted = new Promise<never>((_, reject) => {
    stop = issue => {
      if (controller.signal.aborted) return
      reject(issue)
      controller.abort()
    }
  })
  const abort = () => stop(new NearbyIssue('cancelled'))
  const timer = setTimeout(() => stop(new NearbyIssue('unavailable', '等待超时，没有确认结果。')), ms)
  wait.signal?.addEventListener('abort', abort, { once: true })
  publishCancel(stop)
  return Promise.race([aborted, Promise.resolve().then(async () => {
    if (controller.signal.aborted) throw new NearbyIssue('cancelled')
    return run(controller.signal)
  })]).finally(() => {
    clearTimeout(timer)
    wait.signal?.removeEventListener('abort', abort)
  })
}
function ensureActive(signal: { readonly aborted: boolean }) {
  if (signal.aborted) throw new NearbyIssue('cancelled')
}

/** 微信 Android 可显式发起服务发现；不启动后台发现、固定中继、文件读取或静默配对。 */
export function createNearby({ platform = platformOf(), driver, peerTtlMs = 30_000 }:
  { platform?: NearbyPlatform; driver?: NearbyDriver; peerTtlMs?: number } = {}) {
  const host = platform === 'h5' || platform === 'weapp' || platform === 'android' || platform === 'ios' ? platform : 'unknown'
  const systemDiscovery = !driver && host === 'weapp' ? wechatDiscovery() : undefined
  const nativeHost = nativeNearbyHost()
  const mdns = !driver && nativeHost?.platform === host && nativeHost.available() ? nativeHost : undefined
  driver ??= systemDiscovery ?? (mdns ? nativeDiscovery(mdns) : undefined)
  const mode = driver?.mode
  const acceptedMode = mode === 'simulation' || mode === 'trusted_transport' || mode === 'platform_discovery'
  const activeMode = acceptedMode ? mode : 'unsupported'
  const discover = acceptedMode ? driver?.discover?.bind(driver) : undefined
  const pair = acceptedMode && mode !== 'platform_discovery' ? driver?.pair?.bind(driver) : undefined
  const prefix = 'nearby-' + ++instance
  const now = () => typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()
  let sequence = 0, validUntil = 0, active: Stop | undefined, busy = false
  let peers = new Map<string, NearbyPeer>()
  let advertising: AbortController | undefined
  function fallback() {
    if (host === 'weapp') return '微信端需要相应的系统接口；服务发现本身不支持配对。'
    if (host === 'h5') return '浏览器端没有默认设备发现或配对能力。'
    if (host === 'android' || host === 'ios') return '此原生端尚未接入局域网适配器。'
    return messages.unsupported
  }
  async function job<T>(name: string, task: () => Promise<T>): Promise<Result<T>> {
    let owned = false
    try {
      if (busy) throw new NearbyIssue('unavailable', '已有一个局域网操作，请完成或取消后重试。')
      busy = true; owned = true
      return { ok: true, value: await task() }
    } catch (cause) {
      const fault = cause instanceof NearbyIssue ? cause : new NearbyIssue('execution_failed')
      return capabilityFailure('nearby.' + name, host, fault.reason, fault.message ||
        (fault.reason === 'unsupported' ? fallback() : messages[fault.reason]))
    } finally { if (owned) { busy = false; active = undefined } }
  }
  function run<T>(wait: NearbyWait, ms: number, work: (signal: AbortSignal) => Promise<T>) {
    return deadline(wait, ms, work, cancel => { active = cancel }, () => {
      if (typeof AbortController !== 'function') throw new NearbyIssue('unsupported', '此适配器需要支持可取消的运行环境。')
      return new AbortController()
    })
  }
  async function confirmAndPair(target: NearbyTarget, options?: NearbyPairOptions): Promise<NearbyPair> {
    if (!pair) throw new NearbyIssue('unsupported')
    if (typeof options?.confirm !== 'function') throw new NearbyIssue('permission_denied', '先由用户确认本次选择的配对目标。')
    return run(options, 45_000, async signal => {
      const accepted = await options.confirm(target, signal)
      ensureActive(signal)
      if (accepted !== true) throw new NearbyIssue('cancelled')
      if (target.kind === 'peer' && (now() >= validUntil || peers.get(target.peer.id) !== target.peer))
        throw new NearbyIssue('unavailable', '设备发现结果已过期，请重新发现并选择。')
      const requestId = prefix + '-' + ++sequence // 本地回调对应编号，不是密钥或认证随机数。
      const response = fromDriver(await pair({ requestId, target, signal }))
      ensureActive(signal)
      if (response?.requestId !== requestId) throw new NearbyIssue('execution_failed', '收到不属于本次配对的回复。')
      if (response.status === 'declined') throw new NearbyIssue('cancelled', '对端没有批准本次配对。')
      if (response.status !== 'accepted' || !validId(response.peerId) || response.peerConfirmed !== true ||
          response.identityVerified !== true || response.authenticatedTransport !== true ||
          (target.kind === 'peer' && response.peerId !== target.peer.id) ||
          (target.kind === 'address' && response.address !== target.address))
        throw new NearbyIssue('execution_failed', '无法确认该目标的身份、同意或受认证的连接，未建立配对。')
      return { state: mode === 'simulation' ? 'simulated' : 'paired', peerId: response.peerId }
    })
  }
  return {
    /** 例：const paired = await nearby.chat({ exchange, confirm, onText })；无公网信令。 */
    receive:receiveFiles, sendDocument, getLocalDeviceIdentity, chat, call, getCallCapabilities, getSignalCodes, createSignalScanner, createRoom:createChatRoom, createReceiveCache, getContactCard, scanSend, touchSend, sendText, sendFile, sendFiles, shareClipboard,
    /** 例：nearby.getCapabilities()；只读配置，不探测网络。 */
    getCapabilities() {
      return { platform: host, mode: activeMode, discover: !!discover, pair: !!pair, manualAddress: !!pair, advertise: !!mdns }
    },
    /** 例：await nearby.scan()；只查应用自己的服务类型，不枚举 IP。 */
    async scan(wait: NearbyScanOptions = {}): Promise<Result<NearbyDiscovery>> {
      return job('scan', async () => {
        if (!discover || !acceptedMode) throw new NearbyIssue('unsupported')
        if (!Number.isInteger(peerTtlMs) || peerTtlMs <= 0 || peerTtlMs > 120_000)
          throw new NearbyIssue('execution_failed', '发现结果的有效时间须在 1 至 120000 毫秒之间。')
        const defaultWait = mdns ? 35_000 : 5000
        const timeout = wait.timeoutMs ?? defaultWait
        const windowMs = wait.windowMs ?? Math.min(2000, Math.max(1, Math.floor(timeout * 0.6)))
        if (wait.windowMs !== undefined && (!Number.isInteger(windowMs) || windowMs < 1 || windowMs > 25_000 || windowMs >= timeout))
          throw new NearbyIssue('execution_failed', '发现取样时长须为 1 至 25000 毫秒，且小于总等待时间。')
        const scope = { service, maxPeers, windowMs }, discoveryMode = mode
        function publish(result: Result<readonly NearbyAdvertisement[]>, signal: { readonly aborted: boolean }): NearbyDiscovery {
          const rows = fromDriver(result)
          ensureActive(signal)
          peers = candidates(rows)
          validUntil = now() + peerTtlMs
          return { mode: discoveryMode, peers: Object.freeze([...peers.values()]) }
        }
        if (systemDiscovery) return deadline(wait, 5000,
          async (signal: DiscoverySignal) => publish(await systemDiscovery.discover({ ...scope, signal }), signal),
          cancel => { active = cancel }, discoveryController)
        return run(wait, defaultWait, async signal => publish(await discover({ ...scope, signal }), signal))
      })
    },
    /** 例：await nearby.advertise(port)；仅显式公布正在监听的应用端口，退到后台或到期即撤销。 */
    async advertise(port: number, options: NearbyAdvertiseOptions = {}): Promise<Result<NearbyVisibility>> {
      if (!mdns) return capabilityFailure('nearby.advertise', host, 'unsupported', '当前宿主不支持发布本地服务。')
      if (advertising) return capabilityFailure('nearby.advertise', host, 'unavailable', '本页已有一个可见服务。')
      const owned = new AbortController(), abort = () => owned.abort()
      advertising = owned
      options.signal?.addEventListener('abort', abort, { once: true })
      if (options.signal?.aborted) abort()
      const release = () => {
        options.signal?.removeEventListener('abort', abort)
        if (advertising === owned) advertising = undefined
      }
      try {
        const result = await advertiseNative(mdns, port, {...options, signal:owned.signal})
        if (result.ok) void result.value.closed.finally(release)
        else release()
        return result
      } catch { release(); return capabilityFailure('nearby.advertise', host, 'execution_failed', '未能公布本地服务。') }
    },
    /** 例：await nearby.pair(device.id, { confirm: askUser })；只接受当前发现结果中的选中设备。 */
    async pair(id: string, options?: NearbyPairOptions) {
      return job('pair', async () => {
        if (!pair) throw new NearbyIssue('unsupported')
        const peer = peers.get(id)
        if (!peer || now() >= validUntil) throw new NearbyIssue('unavailable', '请先发现并明确选择一台在有效期内的设备。')
        return confirmAndPair(Object.freeze({ kind: 'peer', peer }), options)
      })
    },
    /** 例：await nearby.pairAddress(userEnteredAddress, { confirm: askUser })；不扫地址、不尝试其他主机。 */
    async pairAddress(value: string, options?: NearbyPairOptions) {
      return job('pairAddress', async () => {
        if (!pair) throw new NearbyIssue('unsupported')
        return confirmAndPair(Object.freeze({ kind: 'address', address: literalEndpoint(value) }), options)
      })
    },
    /** 例：nearby.clear()；撤销当前等待并丢弃发现结果，不建立/恢复配对。 */
    clear() {
      advertising?.abort()
      peers.clear()
      validUntil = 0
      active?.(new NearbyIssue('cancelled'))
    },
  }
}

// 宿主可延迟注册或更新；平台/宿主变化时取消旧会话并重建，不在导入或查询时启动发现。
let shared: ReturnType<typeof createNearby> | undefined
let sharedHost: ReturnType<typeof nativeNearbyHost>
let sharedPlatform: NearbyPlatform | undefined
let sharedWechat: ReturnType<typeof wechat>['runtime']
function current() {
  const host = nativeNearbyHost(), platform = platformOf()
  const runtime = platform === 'weapp' ? wechat().runtime : undefined
  if (!shared || host !== sharedHost || platform !== sharedPlatform || runtime !== sharedWechat) {
    shared?.clear()
    sharedHost = host; sharedPlatform = platform; sharedWechat = runtime
    shared = createNearby({ platform })
  }
  return shared
}
/** 业务使用的共享入口。只有用户点击查找或公开服务时才启动系统操作。 */
export const nearby: ReturnType<typeof createNearby> = {
  receive:receiveFiles, sendDocument, getLocalDeviceIdentity, chat, call, getCallCapabilities, getSignalCodes, createSignalScanner, createRoom:createChatRoom, createReceiveCache, getContactCard, scanSend, touchSend, sendText, sendFile, sendFiles, shareClipboard,
  getCapabilities: () => current().getCapabilities(),
  scan: (options) => current().scan(options),
  advertise: (port, options) => current().advertise(port, options),
  pair: (id, options) => current().pair(id, options),
  pairAddress: (address, options) => current().pairAddress(address, options),
  clear: () => current().clear(),
}

export { createLocalTransfer, localTransfer } from './transfer.ts'
export type { LocalTransferChannel, LocalTransferFile, LocalTransferOptions, LocalTransferOutcome, LocalTransferPeer } from './transfer.ts'

export { configureNativeChat } from './chat.ts'
export type { NativeChatRuntime, NearbyChatOptions } from './chat.ts'
export type { NearbyChat, ChatFile, ChatFileOptions, ChatSendOptions, ChatHandlers } from './messaging.ts'

export type { SignalImage, SignalPages, ScanProgress } from './signal-qr.ts'
export type { ChatRoom, CreateRoomOptions, RoomDelivery, RoomMember, RoomRoster, RoomText } from './room.ts'
export type { ReceiveCache } from './resume.ts'
export type { NearbyContact, ContactCard, ContactPrompt, ScanSendOptions, TouchSendOptions } from './contact.ts'
export type { FileBatch, BatchDelivery, ClipboardShareOptions, FileSendOptions } from './sending.ts'
export { createLocalReceiver } from './receiver.ts'
export type { LocalReceiveOptions, LocalReceiveItem, LocalReceiveReview, LocalReceiveRequest, LocalReceiveResponse, LocalStreamSink, LocalStreamOptions } from './receiver.ts'

export { configureNativeHttps } from './native-https.ts'
export type { NativeHttpsBridge, LocalReceipt, LocalReceiptOptions } from './native-https.ts'

export type {LocalDeviceContact,LocalDocumentOptions,LocalDocumentDelivery} from './native-send.ts'

export { configureNativeCall } from './call.ts'
export type { NativeCallHost, NearbyCall, NearbyCallMode, NearbyCallOptions } from './call.ts'
