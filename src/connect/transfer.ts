import { capabilityFailure, type Reason, type Result } from '../platform/capability.ts'
import type { NearbyPlatform } from './index.ts'

const route = '/api/localsend/v2'
const fileId = 'selected-file'
const maxBytes = 2 * 1024 * 1024
const digestPattern = /^[a-f0-9]{64}$/
const tokenPattern = /^[A-Za-z0-9_.~-]{1,128}$/
const unsafeText = /[\u0000-\u001f\u007f-\u009f\u061c\u200e-\u200f\u202a-\u202e\u2066-\u2069]/
type Metadata = Readonly<{ name: string; size: number }>
export type LocalTransferPeer = Readonly<{ id: string; label: string }>
export type LocalTransferFile = Readonly<{ name: string; bytes: Uint8Array }>
/** 对端在准备阶段明确不需要文件时，未上传任何字节，不表示文件已经送达。 */
export type LocalTransferOutcome = { state: 'test_sent'; bytes: number } | { state: 'no_transfer_needed'; bytes: 0 }
type Review = Readonly<{ peer: LocalTransferPeer; file: Metadata }>
export type LocalTransferOptions = {
  to: string
  /** 应用用真实确认交互返回布尔值；没有默认同意。 */
  confirm: (review: Review, signal: AbortSignal) => boolean | Promise<boolean>
  signal?: AbortSignal
  timeoutMs?: number
}
type PrepareBody = {
  info: { alias: string; version: '2.2'; deviceModel: null; deviceType: 'headless'; protocol: 'https'; fingerprint: string; port: number }
  files: Record<string, { id: string; fileName: string; size: number; fileType: 'application/octet-stream'; sha256: string }>
}
type WireOperation =
  | { phase: 'prepare'; path: string; body: PrepareBody }
  | { phase: 'upload'; path: string; body: Uint8Array }
  | { phase: 'cancel'; path: string }
export type LocalTransferChannel = {
  /** 只用于受控测试，不是可用任意 URL 构建的生产局域网驱动。 */
  mode: 'controlled_test'
  peer: LocalTransferPeer
  sender: Readonly<{ alias: string; port: number; fingerprint: string }>
  /** 已绑定单一对端的受认证通道；仅执行 POST，不跟随跳转。 */
  post(operation: WireOperation, signal: AbortSignal): Promise<{ status: number; json?: unknown }>
  /** 使用宿主已有 SHA-256 实现，不由 SDK 自行实现。 */
  sha256(bytes: Uint8Array): string | Promise<string>
}

class TransferIssue extends Error {
  readonly reason: Reason
  constructor(reason: Reason, message: string) { super(message); this.reason = reason }
}
function platformOf(platform?: NearbyPlatform): NearbyPlatform {
  let value = platform
  if (!value) {
    try { value = process.env.TARO_ENV as NearbyPlatform } catch { /* 无 process 的原生运行时 */ }
  }
  return value === 'weapp' || value === 'h5' || value === 'android' || value === 'ios' ? value : 'unknown'
}
export function boundedLabel(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= limit &&
    value.trim() === value && !unsafeText.test(value)
}
export function validFile(name: unknown): name is string {
  return boundedLabel(name, 120) && !/[\\/:*?"<>|]/.test(name) && !name.endsWith('.') &&
    !/^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(name)
}
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
function selectedToken(data: unknown): { sessionId: string; token: string } {
  const envelope = record(data)
  const session = envelope?.sessionId, files = record(envelope?.files)
  const token = files && Object.prototype.hasOwnProperty.call(files, fileId) && files[fileId]
  if (typeof session !== 'string' || !tokenPattern.test(session) || !files ||
      Object.keys(files).length !== 1 || typeof token !== 'string' || !tokenPattern.test(token))
    throw new TransferIssue('execution_failed', '对端未返回与所选文件对应的有效接收确认。')
  return { sessionId: session, token }
}
function expect(reply: { status: number }, phase: 'prepare' | 'upload') {
  const status = reply?.status
  if (status === 200 || (phase === 'upload' && status === 204)) return
  if (phase === 'prepare' && status === 403)
    throw new TransferIssue('cancelled', '对端未接收此文件，未传输文件内容。')
  if (status === 401 || status === 403)
    throw new TransferIssue('permission_denied', '对端没有授权本次传输。')
  if (status === 409 || status === 429)
    throw new TransferIssue('unavailable', '对端暂时无法接收，请确认后手动重试。')
  if (phase === 'upload' && status === 422)
    throw new TransferIssue('execution_failed', '对端校验未通过，未确认传输成功。')
  throw new TransferIssue('execution_failed', '对端没有确认传输完成。')
}

/** 例：const transfer = createLocalTransfer({ channel: selectedTestChannel })。不内置发现、真实网络或文件系统。 */
export function createLocalTransfer({ channel, platform }: { channel?: LocalTransferChannel; platform?: NearbyPlatform } = {}) {
  const host = platformOf(platform)
  const active = typeof AbortController === 'function' && channel?.mode === 'controlled_test' && typeof channel.post === 'function' && typeof channel.sha256 === 'function' &&
    typeof channel.peer?.id === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(channel.peer.id) && boundedLabel(channel.peer.label, 64) &&
    boundedLabel(channel.sender?.alias, 64) && Number.isInteger(channel.sender?.port) &&
    channel.sender.port > 0 && channel.sender.port <= 65535 && typeof channel.sender.fingerprint === 'string' &&
    digestPattern.test(channel.sender.fingerprint)
    ? channel : undefined
  const peer = active && Object.freeze({ id: active.peer.id, label: active.peer.label })
  const sender = active && { alias: active.sender.alias, port: active.sender.port, fingerprint: active.sender.fingerprint }
  const post = active?.post.bind(active)
  const sha256 = active?.sha256.bind(active)
  let busy = false
  return {
    /** 例：localTransfer.getCapabilities()；只读配置，无文件或网络动作。 */
    getCapabilities() { return { platform: host, mode: active ? 'controlled_test' as const : 'unsupported' as const, maxBytes } },
    /** 例：await transfer.sendFile({ name, bytes }, { to: selectedId, confirm: showSendDialog })。一次仅传一个明确选择的文件。 */
    async sendFile(file: LocalTransferFile, options?: LocalTransferOptions): Promise<Result<LocalTransferOutcome>> {
      const fail = (reason: Reason, message: string) => capabilityFailure<LocalTransferOutcome>('localTransfer.sendFile', host, reason, message)
      if (!peer || !sender || !post || !sha256 || typeof AbortController !== 'function')
        return fail('unsupported', '本端尚未接入已验收的局域网文件传输能力。')
      if (busy) return fail('unavailable', '已有文件在传，请完成或取消后再发送。')
      if (typeof options?.confirm !== 'function' || options.to !== peer.id)
        return fail('permission_denied', '请明确选择当前对端，并确认发送此文件。')
      if (options.signal?.aborted) return fail('cancelled', '已取消发送，未发送文件内容。')
      const ms = options.timeoutMs ?? 45_000
      if (!Number.isInteger(ms) || ms < 1 || ms > 120_000)
        return fail('execution_failed', '等待时间须在 1 至 120000 毫秒之间。')
      if (!validFile(file?.name) || !(file?.bytes instanceof Uint8Array) ||
          file.bytes.byteLength < 1 || file.bytes.byteLength > maxBytes)
        return fail('execution_failed', '请选择一个 1 字节至 2 MiB 的内存文件，只传文件名，不传路径。')

      const meta = Object.freeze({ name: file.name, size: file.bytes.byteLength })
      const bytes = new Uint8Array(file.bytes) // 等待期间业务不能替换用户确认的内容。
      const confirm = options.confirm, external = options.signal
      const ctl = new AbortController()
      let session: string | undefined, uploadStarted = false, cancelSent = false
      const stopped = () => new TransferIssue('cancelled',
        uploadStarted ? '已停止本端等待；请核对对端是否收到内容。' : '已取消发送，未发送文件内容。')
      const check = () => { if (ctl.signal.aborted) throw stopped() }
      function cancelKnownSession() {
        if (!session || cancelSent || !post) return
        cancelSent = true
        // 最多一次尽力取消；不能把本端取消解释为对端已回滚。
        const cleanup = new AbortController(), timer = setTimeout(() => cleanup.abort(), 1000)
        const path = route + '/cancel?sessionId=' + encodeURIComponent(session)
        void Promise.resolve().then(() => post({ phase: 'cancel', path }, cleanup.signal))
          .catch(() => {}).finally(() => clearTimeout(timer))
      }
      let rejectStop!: (error: TransferIssue) => void
      const pending = new Promise<never>((_, reject) => { rejectStop = reject })
      const stop = (issue: TransferIssue) => { if (!ctl.signal.aborted) { rejectStop(issue); ctl.abort() } }
      const abort = () => stop(stopped())
      busy = true
      external?.addEventListener('abort', abort, { once: true })
      const timer = setTimeout(() => stop(new TransferIssue('unavailable',
        uploadStarted ? '等待对端确认超时；请核对对端是否收到内容。' : '等待对端同意超时，未发送文件内容。')), ms)
      try {
        const run = async () => {
          check()
          const confirmed = await confirm(Object.freeze({ peer, file: meta }), ctl.signal)
          check()
          if (confirmed !== true) throw stopped()
          const digest = await sha256(bytes)
          check()
          if (typeof digest !== 'string' || !digestPattern.test(digest)) throw new TransferIssue('execution_failed', '不能校验所选文件。')

          const prepared = await post({
            phase: 'prepare', path: route + '/prepare-upload',
            body: {
              info: { ...sender, version: '2.2', deviceModel: null, deviceType: 'headless', protocol: 'https' },
              files: { [fileId]: { id: fileId, fileName: meta.name, size: meta.size, fileType: 'application/octet-stream', sha256: digest } },
            },
          }, ctl.signal)
          if (prepared?.status === 204) {
            check()
            return { state: 'no_transfer_needed', bytes: 0 } as const
          }
          expect(prepared, 'prepare')
          const grant = selectedToken(prepared.json)
          session = grant.sessionId
          if (ctl.signal.aborted) { cancelKnownSession(); throw stopped() }
          const path = route + '/upload?sessionId=' + encodeURIComponent(grant.sessionId) +
            '&fileId=' + encodeURIComponent(fileId) + '&token=' + encodeURIComponent(grant.token)
          uploadStarted = true
          const reply = await post({ phase: 'upload', path, body: bytes }, ctl.signal)
          check()
          expect(reply, 'upload')
          return { state: 'test_sent' as const, bytes: meta.size }
        }
        return { ok: true, value: await Promise.race([pending, run()]) }
      } catch (error) {
        cancelKnownSession()
        return error instanceof TransferIssue ? fail(error.reason, error.message) :
          fail('execution_failed', uploadStarted ? '未收到传输完成确认，请核对对端。' : '传输未开始，或未获得对端接收确认。')
      } finally {
        clearTimeout(timer)
        external?.removeEventListener('abort', abort)
        busy = false
      }
    },
  }
}

/** 所有默认端均明确降级；导入不会开启服务、选择文件或上传。 */
export const localTransfer = createLocalTransfer()
